import { useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { PartySnapshotSchema, type PartyAction, type PartySnapshot } from '@trackt/shared';
import { http, useViewerId } from './runtime.js';

export function useParty(id: string, openEvents: (path: string) => EventSource, enabled: boolean) {
  const viewer = useViewerId();
  const key = useMemo(() => ['party', viewer, id], [viewer, id]);
  const path = 'parties/' + encodeURIComponent(id);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    enabled,
    retry: false,
    queryFn: async ({ signal }) =>
      PartySnapshotSchema.parse(await http().get(path, { signal }).json()),
    // A concurrent POST or refetch can arrive after a newer stream snapshot.
    structuralSharing: (previous, next) => {
      const old = previous as PartySnapshot | undefined;
      return old && old.revision > (next as PartySnapshot).revision ? old : next;
    },
  });
  const active =
    enabled && query.isSuccess && !['launched', 'cancelled'].includes(query.data.phase);
  useEffect(() => {
    if (!active) return;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 2000;
    function connect() {
      source = openEvents(path + '/events');
      source.onmessage = (event) => {
        const view = PartySnapshotSchema.parse(JSON.parse(event.data));
        delay = 2000;
        client.setQueryData(key, view);
        if (view.phase === 'launched' || view.phase === 'cancelled') source.close();
      };
      source.addEventListener('revoked', () => {
        source.close();
        void client.invalidateQueries({ queryKey: key });
      });
      source.onerror = () => {
        // EventSource retries interrupted connections itself, but stops on HTTP errors.
        if (source.readyState !== source.CLOSED) return;
        void client.invalidateQueries({ queryKey: key });
        retry = setTimeout(connect, delay);
        delay = Math.min(30000, delay * 2);
      };
    }
    connect();
    return () => {
      clearTimeout(retry);
      source.close();
    };
  }, [active, client, key, path, openEvents]);
  const update = useMutation({
    mutationFn: async (action: PartyAction) =>
      PartySnapshotSchema.parse(await http().post(path, { json: action }).json()),
    onSuccess: (data) => client.setQueryData(key, data),
    onError: () => client.invalidateQueries({ queryKey: key }),
  });
  const accessDenied =
    query.error !== null &&
    'response' in query.error &&
    query.error.response instanceof Response &&
    query.error.response.status === 404;
  return { query, update, accessDenied };
}
