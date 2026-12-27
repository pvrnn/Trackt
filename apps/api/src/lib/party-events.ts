import { PassThrough } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { BALLOT_CHANNEL, ballotView, readableParty, type Db } from '@trackt/db';
import { PartySnapshotSchema } from '@trackt/shared';
import { resolveSessionUser } from './session.js';

export function partyEvents(app: FastifyInstance, db: Db) {
  const subscribers = new Map<string, Set<() => void>>();
  let listener: ReturnType<Db['$client']['listen']> | undefined;
  function refresh(id: string) {
    subscribers.get(id)?.forEach((send) => send());
  }
  app.addHook('onClose', async () => {
    const connection = await listener?.catch(() => undefined);
    await connection?.unlisten();
  });

  return async (request: FastifyRequest, id: string, userId: string | undefined) => {
    listener ??= db.$client.listen(BALLOT_CHANNEL, refresh, () => {
      // A reconnected LISTEN socket may have missed commits.
      subscribers.forEach((_, key) => refresh(key));
    });
    try {
      await listener;
    } catch (error) {
      listener = undefined;
      throw error;
    }

    const stream = new PassThrough();
    const group = subscribers.get(id) ?? new Set<() => void>();
    subscribers.set(id, group);
    let busy = false;
    let pending = false;
    const closed = () => stream.destroyed || stream.writableEnded;
    async function publish() {
      if (closed()) return;
      if (busy) {
        pending = true;
        return;
      }
      busy = true;
      try {
        do {
          pending = false;
          // Session memoization is only valid for the initial HTTP request.
          const viewer = userId ? await resolveSessionUser(app, request) : null;
          const party = viewer?.id === userId && (await readableParty(db, id, userId));
          if (!party) {
            stream.end('event: revoked\ndata: {}\n\n');
            return;
          }
          const view = PartySnapshotSchema.parse(
            party.row ? await ballotView(db, party.row, party.actor) : party,
          );
          if (closed()) return;
          stream.write('data: ' + JSON.stringify(view) + '\n\n');
          if (view.phase === 'launched' || view.phase === 'cancelled') stream.end();
        } while (pending && !closed());
      } catch (err) {
        app.log.warn({ err, id }, 'Closing party stream');
        stream.end();
      } finally {
        busy = false;
      }
    }
    const send = () => {
      void publish();
    };
    const heartbeat = setInterval(() => {
      if (stream.writableNeedDrain) stream.destroy();
      else stream.write(': keep-alive\n\n');
    }, 20000);
    stream.once('close', () => {
      clearInterval(heartbeat);
      group.delete(send);
      if (!group.size) subscribers.delete(id);
    });
    group.add(send);
    stream.write('retry: 2000\n\n');
    send();
    return stream;
  };
}
