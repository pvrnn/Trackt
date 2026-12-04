/** The token in a message from the instance's widget page; null for an expired or failed check. */
export function captchaTokenFrom(message: string): string | null {
  try {
    const parsed = JSON.parse(message) as { token?: unknown } | null;
    return typeof parsed?.token === 'string' && parsed.token ? parsed.token : null;
  } catch {
    return null;
  }
}
