import { describe, expect, it } from 'vitest';
import { captchaTokenFrom } from '../../src/lib/captcha';

describe('captchaTokenFrom', () => {
  it('reads the token the widget page reports', () => {
    expect(captchaTokenFrom('{"token":"abc"}')).toBe('abc');
  });

  it('reads an expired check, and anything else a page could post, as no token', () => {
    for (const message of ['{"token":null}', '{"token":""}', '{"token":1}', 'null', 'nope', '']) {
      expect(captchaTokenFrom(message)).toBeNull();
    }
  });
});
