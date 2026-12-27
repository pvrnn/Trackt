import { createHash } from 'node:crypto';
import { IDENTITY_PROVIDER } from './config.mjs';

export const TRACKT_CATALOG_NAMESPACE = 'f8d11238-d681-551c-875d-5ac53892f6e7';

export function uuidV5(name) {
  const namespace = Buffer.from(TRACKT_CATALOG_NAMESPACE.replaceAll('-', ''), 'hex');
  const hash = createHash('sha1')
    .update(Buffer.concat([namespace, Buffer.from(name, 'utf8')]))
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function canonicalMediaKey(provider, kind, externalId) {
  const namespace = provider === 'anilist' && kind === 'webtoon' ? 'manga' : kind;
  return `${provider}:${namespace}:${externalId}`;
}

export function canonicalMediaId(kind, externalId, provider = IDENTITY_PROVIDER[kind]) {
  if (!provider) throw new Error(`No identity provider for kind ${kind}`);
  return uuidV5(canonicalMediaKey(provider, kind, externalId));
}

export function canonicalSeriesSeasonId(showId, seasonNumber) {
  return canonicalMediaId('series', `${showId}:${seasonNumber}`, 'tmdb');
}

export function providerExternalId(row) {
  const provider = IDENTITY_PROVIDER[row.kind];
  return provider ? row.externalIds?.[provider] : undefined;
}

export function expectedCanonicalId(row) {
  const externalId = providerExternalId(row);
  if (externalId === undefined || externalId === null || externalId === '') return null;
  if (row.kind === 'series') {
    if (!Number.isInteger(row.seasonNumber) || row.seasonNumber < 1) return null;
    return canonicalSeriesSeasonId(externalId, row.seasonNumber);
  }
  return canonicalMediaId(row.kind, externalId);
}

export function isUuid(value) {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}
