// idaria ADR 0406: what Discord's errors say never travels upward; a code and a
// fixed sentence do, and the original is logged under the same code.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { InMemorySpeakerHistoryStore } from '@idaria/channel-sdk';
import { Events } from 'discord.js';

import { DiscordConnection, loginErrorCode, type DiscordConnectionDeps } from '../src/discordConnection.js';
import { describeErrorForLog, PLATFORM_ERROR_TEXT, platformErrorText, type PlatformErrorCode } from '../src/platformErrorText.js';
import { createDiscordReadinessProvider } from '../src/readiness.js';
import { readRoster, type RosterMember } from '../src/roster.js';
import {
  createDiscordConversationSendProvider,
  createDiscordTargetedSendProvider,
  type SendProviderDeps,
} from '../src/sendProviders.js';
import { createChannelState } from '../src/state.js';
import { MIRA } from './helpers.js';

const MARKER = 'MARKER https://discord.example/api/webhooks/1/secret-token';
const USER = '123456789012345678';
const CHANNEL = '223456789012345678';
const BOT: RosterMember = { id: 'bot', username: 'idaria', isBot: true };

const platformError = (code = 0, status = 500): Error => Object.assign(new Error(MARKER), { code, status });

const clean = (value: unknown): void => {
  const text = JSON.stringify(value);
  assert.ok(!text.includes('MARKER') && !text.includes('secret-token'), text);
};

function failingBot(error: Error, logs: string[]): SendProviderDeps {
  const fail = async (): Promise<never> => {
    throw error;
  };
  return {
    port: { channel: fail, directChannel: fail, addOwnReaction: fail },
    speakerHistory: new InMemorySpeakerHistoryStore(),
    log: (_level, message) => void logs.push(message),
    isAllowed: () => true,
    allowDms: true,
  };
}

describe('failure text (ADR 0406)', () => {
  it('every sentence is fixed text without a URL', () => {
    for (const code of Object.keys(PLATFORM_ERROR_TEXT) as PlatformErrorCode[]) {
      assert.match(code, /^[a-z][a-z0-9_]*$/);
      assert.doesNotMatch(platformErrorText(code, 403), /:\/\//);
    }
  });

  it('the log line names the allow-listed fields only', () => {
    const line = describeErrorForLog(Object.assign(platformError(50013, 403), { requestBody: 'BODY-SECRET' }));
    assert.match(line, /name=Error status=403 platformCode=50013 message=MARKER/);
    assert.doesNotMatch(line, /BODY-SECRET/);
  });

  it('a login failure is classed by its message, which is never copied', () => {
    assert.equal(loginErrorCode(new Error('Used disallowed intents')), 'login_disallowed_intents');
    assert.equal(loginErrorCode(new Error('An invalid token was provided.')), 'login_invalid_token');
    assert.equal(loginErrorCode(new Error('getaddrinfo ENOTFOUND')), 'login_failed');
  });

  for (const [name, code] of [['a known', 10013], ['an unknown', 0]] as const) {
    it(`sends and reactions with ${name} Discord error carry no platform text; the log does`, async () => {
      const logs: string[] = [];
      const deps = failingBot(platformError(code), logs);
      const lookup = () => deps;
      const outcomes = [
        await createDiscordTargetedSendProvider(lookup).sendToUser(
          { principalId: `user:discord-user:${USER}` },
          { text: 'x' },
        ),
        await createDiscordConversationSendProvider(lookup).sendToConversation(CHANNEL, { text: 'x' }),
        await createDiscordConversationSendProvider(lookup).react!(CHANNEL, USER, 'acknowledge', { asChannelKey: 'k' }),
      ];
      for (const out of outcomes) {
        assert.equal(out.outcome, 'unreachable');
        assert.match(out.outcome === 'unreachable' ? out.message : '', /code [a-z_]+\)$/);
        clean(out);
      }
      assert.equal(logs.filter((l) => l.includes('MARKER')).length, outcomes.length);
    });
  }

  it('a roster that cannot be read says why with its own code and sentence', async () => {
    const logs: string[] = [];
    const roster = await readRoster(
      { type: 'guild', canListMembers: true, memberCount: 2, viewers: async () => { throw platformError(0, 403); } },
      BOT,
      undefined,
      (line) => void logs.push(line),
    );
    assert.equal(roster.statusCode, 'member_list_failed');
    assert.equal(roster.statusDetail, 'The member list could not be read. (HTTP 403, code member_list_failed)');
    clean(roster);
    assert.match(logs.join('\n'), /member_list_failed .*MARKER/);
  });

  it('a readiness check that throws reports no platform text', async () => {
    const logs: string[] = [];
    const provider = createDiscordReadinessProvider(
      () => ({ readinessFacts: async () => { throw platformError(); } }),
      { messageContentIntent: true, guildsSwitchedOff: false },
      (line) => void logs.push(line),
    );
    const report = await provider.check(CHANNEL, { asChannelKey: 'discord-app:1' });
    assert.equal(report.ready, false);
    assert.match(report.missing[0]?.message ?? '', /code readiness_check_failed\)$/);
    clean(report);
    assert.match(logs.join('\n'), /MARKER/);
  });

  it('the connection state the admin page shows carries no platform text', async () => {
    const logs: string[] = [];
    const state = createChannelState();
    const conn = new DiscordConnection({
      channelId: 'c',
      token: 'x',
      log: (_level, message) => void logs.push(message),
      state,
      policy: { guildPolicy: 'mention', allowDms: true, ignoreBots: true, allowlist: new Set() },
      messageContentIntent: true,
      guildMembersIntent: false,
      enableSlashCommand: false,
      speakerHistory: new InMemorySpeakerHistoryStore(),
      planTurn: () => ({ speaker: MIRA, run: async () => ({ text: '' }) }),
    } as DiscordConnectionDeps);
    const client = (conn as unknown as { client: { login: () => Promise<string>; emit: (e: string, v: unknown) => void } }).client;

    client.login = async () => { throw new Error(MARKER); };
    conn.start();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(state.status, 'error');
    // The marker names a token, so it is classed as a rejected token: matched, never copied.
    assert.equal(state.lastError, platformErrorText('login_invalid_token'));
    clean(state);

    client.emit(Events.Error, new Error(MARKER));
    assert.equal(state.lastError, platformErrorText('connection_failed'));
    clean(state);
    assert.match(logs.join('\n'), /login_invalid_token .*MARKER/);
    assert.match(logs.join('\n'), /connection_failed .*MARKER/);
  });
});
