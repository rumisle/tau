// tau's own message content: what a tau row draws (src/tau/components/TauMessage.tsx). The message's `content`
// keeps a rich-message rendering of the same, for previews, copy and the typing draft's handoff.
import type { ApiPageBlock } from '../../api/types';

/** How fast a run's model answered: its first request's wait for a token, its requests' output over their writing */
export type RunSpeed = { firstTokenMs?: number; tokensPerSecond?: number };

export type ApiTauToolStatus = 'running' | 'done' | 'failed';

/** A line in a card under its command: a script's call, a history search's hit, a history read's message */
export type ApiTauToolItem = {
  // In semibold ("Bash", "User", a chat's title), then the text in monospace, its «matched» words bright
  name: string;
  text: string;
  // A hit's time, at the right
  time?: number;
  // A script's call: at work bright, done quieter, failed red with its error; its time from a second up
  state?: 'running' | 'done' | 'failed' | 'cancelled';
  durationMs?: number;
  error?: string;
};

export type ApiTauPart =
  | { type: 'thinking'; text: string }
  | { type: 'text'; blocks: ApiPageBlock[] }
  | {
    type: 'tool';
    id: string;
    // The card's title ("Bash", "Read") and what the call works on, after it
    title: string;
    summary?: string;
    // A command, as `$ …`, or the arguments; then the result's text
    command?: string;
    // The command's language, to color it
    language?: string;
    output?: string;
    // How the output reads: in a language to color (a file read), from its start (a file) or its end (a command)
    outputLanguage?: string;
    isOutputFromStart?: boolean;
    // Lines shown while collapsed, when not the defaults (a command's 3, its output's 6)
    commandLines?: number;
    outputLines?: number;
    // An edit's lines, `+` added and `-` removed, in place of a command
    diff?: string;
    // The summary's other words, dimmer: a history call's arguments that are not defaults
    summaryWords?: string;
    // The summary in words, not monospace (a history read's chat)
    isSummaryPlain?: boolean;
    // Lines after the command: folded, the first three and how many more, or how many earlier and the last three
    items?: ApiTauToolItem[];
    itemsFolded?: 'more' | 'earlier' | 'earlierCalls';
    // Said instead of lines when there are none ("No results")
    itemsEmpty?: string;
    // The output's error, under the rest (a script's)
    error?: string;
    // The images the result has, by media ID (a read image, a script's), shown in the card
    images?: { id: string; width?: number; height?: number }[];
    startedAt?: number;
    status: ApiTauToolStatus;
    durationMs?: number;
    // A command its call left running (server/src/bash.ts): no spinner, "background" by its time
    isBackground?: boolean;
  }
  | {
    type: 'subagent';
    name: string;
    // "working", "worked 5s", "answered", "failed"
    state: string;
    isFailed?: boolean;
    isWorking?: boolean;
    task: string;
    // Its conversation, which a click opens
    conversationId?: number;
    // What a spawn runs on, when not as its parent: "haiku-4-5, thinking low, forked from this chat"
    meta?: string;
    answer?: ApiPageBlock[];
  }
  // A channel's message (server/src/channels.ts): one this chat said, one it got, or one in the channel's own chat
  | {
    type: 'channel';
    // This chat's own call: what it did, drawn as its other calls are; absent for a message it got
    action?: 'say' | 'join' | 'leave';
    // The channel's name and conversation, which a click on the name opens
    channel: string;
    channelId?: number;
    // The message there, which a click on the card opens the channel at
    entryId?: number;
    // Who said it, when not this chat: a chat by its title, which a click opens, or the user
    sender?: { title: string; conversationId?: number };
    // What came of it, on the right: "to 3 members, woke 1", "4 members", "mentioned you"
    state?: string;
    isWorking?: boolean;
    isFailed?: boolean;
    // It names this chat, so it woke it
    isMention?: boolean;
    text?: ApiPageBlock[];
  }
  // A timer's fire (server/src/timers.ts, docs/timers.md): the timer, its schedule, which fire, and the prompt read
  | {
    type: 'timer';
    title: string;
    schedule: string;
    // "fire 12", "fire 12, late"
    state: string;
    prompt: ApiPageBlock[];
  }
  // Where the answer will be, while the agent works and has written nothing yet
  | {
    type: 'waiting';
    // The server asking the model again after an error: the attempt that comes, when, and why in a few words
    retry?: { attempt: number; at?: number; reason: string };
  }
  // An error the run ended on, after the server's retries: why, and Retry
  | { type: 'error'; text: string }
  // A compaction's summary, which the model reads instead of what came before: why and when, then the summary
  | { type: 'compaction'; reason: string; summary: ApiPageBlock[] }
  // A compaction that ended unused, a small note where the chat was then: moved on, failed, nothing to compact
  | { type: 'note'; text: string };

export interface ApiTauContent {
  role: 'assistant' | 'notice';
  parts: ApiTauPart[];
  // The last message of a run: its footer, how long the run took
  runEnd?: { workedForMs?: number; retries?: number } & RunSpeed;
  // What Copy copies: the answer's Markdown
  copyText?: string;
}
