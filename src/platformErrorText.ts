/**
 * What this channel reports UPWARD when a call to Discord failed: to the kernel
 * as a send or reaction outcome, a roster's `statusDetail` / `statusCode` and a readiness issue, and to operators as the connection state on the admin page
 * (idaria ADR 0406).
 *
 * Three rules hold for every text here:
 *
 *  - **A stable code.** Lower snake case, one per failure class, never built
 *    from platform text. Where the contract has a `code` field, that field
 *    keeps its contract value; the code of this module rides in the sentence,
 *    so the operator finds the log line from what they see.
 *  - **A fixed sentence** written here, in English. It may carry the HTTP
 *    status. It never carries the platform's error text, a response body, a
 *    URL, a token or a platform id: the kernel hands these strings to models
 *    and into the operator UI.
 *  - **The original goes to the server log** under the same code
 *    ({@link logPlatformError}), from an allow-list of fields.
 */

export const PLATFORM_ERROR_TEXT = Object.freeze({
  send_failed: 'Discord did not accept the message.',
  direct_send_failed: 'Discord did not accept the direct message.',
  user_unknown: 'Discord does not know this user.',
  dm_blocked: 'The user does not accept direct messages from this bot.',
  channel_unknown: 'The bot does not know this channel; it has not been added to that server.',
  post_forbidden: 'The bot may not post in this channel.',
  reaction_target_gone: 'The message or channel is gone or not visible to this bot.',
  reaction_forbidden: 'The bot may not react here; it needs Add Reactions and Read Message History.',
  reaction_rate_limited: 'Discord rate limit; no reaction was set.',
  reaction_failed: 'Discord did not accept the reaction.',
  member_list_failed: 'The member list could not be read.',
  readiness_check_failed: 'The channel could not be checked.',
  login_failed: 'The login to Discord failed.',
  login_invalid_token: 'The login failed: invalid bot token. Check the token in the Developer Portal (reset it if needed) and reinstall the plugin.',
  login_disallowed_intents: 'The login was refused: a privileged intent is not enabled. Switch off the message content or server members intent in the plugin settings, or enable it in the Developer Portal under Bot, Privileged Gateway Intents.',
  connection_failed: 'The connection to Discord reported an error.',
} as const);

export type PlatformErrorCode = keyof typeof PLATFORM_ERROR_TEXT;

/** The HTTP status an error carries (`status` or `statusCode`), if it is a real one. */
export function platformErrorStatus(err: unknown): number | undefined {
  const record = (err ?? {}) as { status?: unknown; statusCode?: unknown };
  const status = typeof record.status === 'number' ? record.status : record.statusCode;
  return typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
}

/** The fixed sentence of `code`, with the code and, if known, the HTTP status. */
export function platformErrorText(code: PlatformErrorCode, status?: number): string {
  const reference = status !== undefined ? `HTTP ${String(status)}, code ${code}` : `code ${code}`;
  return `${PLATFORM_ERROR_TEXT[code]} (${reference})`;
}

const MAX_LOGGED_LENGTH = 500;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_LOGGED_LENGTH);
}

/** One line of the allow-listed fields of an error, for the server log only. */
export function describeErrorForLog(err: unknown): string {
  const record = (err ?? {}) as Record<string, unknown>;
  const fields: string[] = [];
  if (err instanceof Error && err.name) fields.push(`name=${oneLine(err.name)}`);
  const status = platformErrorStatus(err);
  if (status !== undefined) fields.push(`status=${String(status)}`);
  const platformCode = record['code'];
  if (typeof platformCode === 'string' || typeof platformCode === 'number') fields.push(`platformCode=${oneLine(String(platformCode))}`);
  fields.push(`message=${oneLine(err instanceof Error ? err.message : String(err))}`);
  if (typeof record['platformDetail'] === 'string') fields.push(`detail=${oneLine(record['platformDetail'])}`);
  return fields.join(' ');
}

/**
 * Log the original failure under the code the kernel receives. `context` is
 * plugin-written (what was attempted), never platform text.
 */
export function logPlatformError(
  code: PlatformErrorCode,
  context: string,
  err: unknown,
  log: (line: string) => void = (line) => console.warn(line),
): void {
  log(`[discord] ${code} ${context}: ${describeErrorForLog(err)}`);
}
