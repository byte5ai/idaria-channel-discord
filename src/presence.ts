import type { ChannelUserRef, ChatMembershipEvent } from '@idaria/channel-sdk';

import { DISCORD_CHANNEL_TYPE } from './renderer.js';

/**
 * Where this bot is, as the kernel needs to know it (#2043, #330):
 *
 *  - `bot_present`: an inbound group message is transport-verified proof that
 *    the bot is in that chat. The kernel refuses a message
 *    subscription (`not_present`) for a chat no channel ever reported
 *    a bot in, so without this no moderator could subscribe a Discord
 *    channel. Emitted on the first message per chat and again after
 *    {@link BOT_PRESENT_REEMIT_MS}, so the kernel's 24 h eligibility window
 *    does not outlive a long-running process's only emit.
 *  - `members_added` / `members_removed`: a person joined or left the server
 *    (Discord's GUILD_MEMBER_ADD / REMOVE, only with the privileged Server
 *    Members intent). Discord has no membership per channel: a server member
 *    is in every channel they may view. The events go to the chats
 *    of that server this bot was observed in (the ones a moderation can
 *    run in), a join only where the new member can view the channel.
 */

export const BOT_PRESENT_REEMIT_MS = 12 * 60 * 60 * 1000;
/** Chats remembered per bot; the oldest is forgotten first. */
export const MAX_TRACKED_CHATS = 2_000;

export interface PresenceDeps {
  /** The emitting channel plugin's catalog id. */
  readonly channelId: string;
  /** `core.emitChatEvent`; absent on an older kernel. */
  readonly emit?: (event: ChatMembershipEvent) => void;
  readonly log: (level: 'warn', message: string, context?: Record<string, unknown>) => void;
  readonly now?: () => number;
}

interface Observed {
  readonly guildId: string;
  readonly emittedAt: number;
}

/** One bot's knowledge of the group chats it was seen in. */
export class BotPresence {
  readonly #observed = new Map<string, Observed>();
  readonly #now: () => number;

  constructor(private readonly deps: PresenceDeps) {
    this.#now = deps.now ?? Date.now;
  }

  /**
   * A message in a group chat reached this bot: it is there. Emits
   * `bot_present` (with the message's author as `addedBy`, best effort) unless
   * it was emitted for this chat within the re-emit interval.
   */
  observe(chatId: string, guildId: string, self: ChannelUserRef, author: ChannelUserRef | undefined, occurredAt: string): void {
    const now = this.#now();
    const previous = this.#observed.get(chatId);
    if (previous && now - previous.emittedAt < BOT_PRESENT_REEMIT_MS) return;
    this.#remember(chatId, { guildId, emittedAt: now });
    this.#emit({
      kind: 'bot_present',
      channelId: this.deps.channelId,
      channelType: DISCORD_CHANNEL_TYPE,
      chatId,
      chatType: 'group',
      members: [self],
      ...(author ? { addedBy: author } : {}),
      occurredAt,
    });
  }

  /** The chats of a server this bot was observed in. */
  chatsIn(guildId: string): readonly string[] {
    return [...this.#observed.entries()].filter(([, o]) => o.guildId === guildId).map(([id]) => id);
  }

  /**
   * A person joined (`added`) or left the server: one membership event per
   * observed chat of that server that `visibleTo` accepts.
   * Returns how many events went out.
   */
  memberChanged(
    guildId: string,
    member: ChannelUserRef,
    change: 'added' | 'removed',
    occurredAt: string,
    visibleTo: (chatId: string) => boolean = () => true,
  ): number {
    let emitted = 0;
    for (const chatId of this.chatsIn(guildId)) {
      if (!visibleTo(chatId)) continue;
      this.#emit({
        kind: change === 'added' ? 'members_added' : 'members_removed',
        channelId: this.deps.channelId,
        channelType: DISCORD_CHANNEL_TYPE,
        chatId,
        chatType: 'group',
        members: [member],
        occurredAt,
      });
      emitted += 1;
    }
    return emitted;
  }

  #remember(chatId: string, observed: Observed): void {
    this.#observed.delete(chatId);
    this.#observed.set(chatId, observed);
    if (this.#observed.size > MAX_TRACKED_CHATS) {
      const oldest = this.#observed.keys().next().value;
      if (oldest !== undefined) this.#observed.delete(oldest);
    }
  }

  /** Fire-and-forget: a failing kernel never breaks the message that carried it. */
  #emit(event: ChatMembershipEvent): void {
    if (!this.deps.emit) return;
    try {
      this.deps.emit(event);
    } catch (err) {
      this.deps.log('warn', 'discord membership event not emitted', {
        kind: event.kind,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
