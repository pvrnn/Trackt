import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifySteamAssertion, fetchSteamProfile } from '../src/routes/v1/steam.js';

const endpoint = 'https://steamcommunity.com/openid/login';
const id = '76561198000000000';
const claimed = 'https://steamcommunity.com/openid/id/' + id;
const target = 'http://localhost:3000/api/v1/me/steam/callback?state=test';
const assertion = () =>
  new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': endpoint,
    'openid.claimed_id': claimed,
    'openid.identity': claimed,
    'openid.return_to': target,
    'openid.signed': 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.response_nonce': 'nonce',
    'openid.assoc_handle': 'handle',
    'openid.sig': 'signature',
  });
afterEach(() => vi.unstubAllGlobals());
describe('Steam OpenID', () => {
  it('validates the signed identity against Steam', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n'));
    vi.stubGlobal('fetch', fetch);
    expect(await verifySteamAssertion(assertion(), target)).toBe(id);
    expect(fetch).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({ method: 'POST', redirect: 'error' }),
    );
  });
  it('rejects spoofed identity, destination and invalid assertions', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('is_valid:false\n'));
    vi.stubGlobal('fetch', fetch);
    const query = assertion();
    query.set('openid.identity', 'https://evil.test/id/' + id);
    await expect(verifySteamAssertion(query, target)).rejects.toThrow();
    await expect(verifySteamAssertion(assertion(), target + '2')).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    await expect(verifySteamAssertion(assertion(), target)).rejects.toThrow();
  });
  it('uses the verified SteamID to retrieve the avatar and name', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          response: {
            players: [
              {
                steamid: id,
                personaname: 'Player',
                avatarfull: 'https://avatars.steamstatic.com/avatar.jpg',
              },
            ],
          },
        }),
      ),
    );
    expect(await fetchSteamProfile('test-key', id)).toEqual({
      steamId: id,
      name: 'Player',
      avatarUrl: 'https://avatars.steamstatic.com/avatar.jpg',
    });
  });
});
