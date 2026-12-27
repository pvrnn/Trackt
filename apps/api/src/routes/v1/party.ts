import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { readableParty, ballotIdentity, ballotView, actOnBallot, BallotError } from '@trackt/db';
import { PartyActionSchema, PartySnapshotSchema, ApiErrorSchema } from '@trackt/shared';
import { partyEvents } from '../../lib/party-events.js';
import { getSessionUser } from '../../lib/session.js';

export const partyRoutes: FastifyPluginAsyncZod = async (app) => {
  const schema = {
    params: z.object({ id: z.uuid() }),
    response: { 200: PartySnapshotSchema, 404: ApiErrorSchema, 409: ApiErrorSchema },
  };
  const path = '/parties/:id';
  app.get(path, { schema }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const viewer = await getSessionUser(app, request);
    const db = app.deps.db;
    const party = db && (await readableParty(db, request.params.id, viewer?.id));
    if (!db || !party) return reply.status(404).send({ error: 'Party unavailable' });
    return party.row ? ballotView(db, party.row, party.actor) : party;
  });
  const subscribe = app.deps.db && partyEvents(app, app.deps.db);
  app.get(
    path + '/events',
    { exposeHeadRoute: false, schema: { params: schema.params } },
    async (request, reply) => {
      const db = app.deps.db;
      const viewer = await getSessionUser(app, request);
      const party = db && (await readableParty(db, request.params.id, viewer?.id));
      if (!subscribe || !party) return reply.status(404).send({ error: 'Party unavailable' });
      const stream = await subscribe(request, request.params.id.toLowerCase(), viewer?.id);
      reply.raw.once('close', () => stream.destroy());
      if (reply.raw.destroyed) stream.destroy();
      return reply
        .type('text/event-stream; charset=utf-8')
        .header('Cache-Control', 'private, no-store, no-transform')
        .header('X-Accel-Buffering', 'no')
        .send(stream);
    },
  );
  app.post(path, { schema: { ...schema, body: PartyActionSchema } }, async (request, reply) => {
    const viewer = await getSessionUser(app, request);
    const db = app.deps.db;
    const actor = db && viewer && (await ballotIdentity(db, viewer.id));
    if (!db || !actor) return reply.status(404).send({ error: 'Party unavailable' });
    try {
      const row = await actOnBallot(db, request.params.id, actor, request.body);
      return await ballotView(db, row, actor);
    } catch (error) {
      if (error instanceof BallotError) return reply.status(409).send({ error: error.message });
      throw error;
    }
  });
};
