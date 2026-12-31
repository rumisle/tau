import { type Page, part, slot, value } from "tau";
import type { JSX, ViewRef } from "nsh";
import type { Dialog } from "tau/client";
import type { Level, Model } from "tau/models";
import type { Found } from "tau/search";
import type { Item, Post, Step, Work } from "tau/transcript";
import type { IconName } from "tau/ui";

export interface Chat {
  /** The server's key and the chat's number, as in a tau link: `7fa1b2c3/42`. */
  id: string;
  title: string;
  /** The last thing said, in one line. */
  line: string;
  /** When that was. */
  at: number;
  working: boolean;
  unread: boolean;
  /** The user marked it as unread. */
  marked: boolean;
  archived: boolean;
  /** When it was pinned. */
  pinned?: number;
  /** A subagent's chat has an owner: the chat that started it. */
  kind: "chat" | "subagent" | "channel";
  owner?: string;
}
/** The chats that are not archived, the latest first. Subagents' are left out. */
export const chats = value<Chat[]>("chat.chats");
export const archived = value<Chat[]>("chat.archived");
/** Hears which chats changed on the server, as it tells of them. `news`: false for what happened while it was away. */
export const dialogChanges = slot<(changed: Dialog[], news: boolean) => void>("chat.changes");
/** Any chat, also those that `chats` leaves out. */
export const chatInfo = value<(chat: string) => Chat | undefined>("chat.info");
/** The chats under one, started by it or by those it started, that work now. */
export const workingUnder = value<(chat: string) => Chat[]>("chat.under");
/** Whether this computer tells the user of chats that are done, also while they are in another app. Then their phone need
 * not. */
export const notifies = slot<() => boolean>("chat.notifies");
/** What was said and done in a chat that is on the screen. */
export const items = value<(chat: string) => readonly Item[]>("chat.items");
/** How much of the model's window it takes, and what it cost. `cached`: the share that was read from the cache. */
export const usage = value<(chat: string) => { tokens: number; cost: number; cached: number }>("chat.usage");

/** What can be done with a chat. */
export interface Actions {
  rename(chat: string, title: string): void;
  archive(chat: string): void;
  unarchive(chat: string): void;
  pin(chat: string, on: boolean): void;
  mark(chat: string, unread: boolean): void;
  readAll(): void;
  stop(chat: string): void;
  compact(chat: string): void;
  /** What it runs on from its next answer. */
  runOn(chat: string, model: Model, level: Level): void;
  /** Opens it where a search found something. */
  openFound(chat: string, found: Found | undefined, query: string): void;
  /** Opens a link, to a chat of tau's or elsewhere. */
  openLink(url: string): void;
}
export const actions = value<Actions>("chat.actions");
/** The chat that a page shows. */
export const chatIn = (page: Page | undefined) => (page?.kind === "chat" ? page.key : undefined);
/** Which message field a page has, by the `chat` its composer tools get: also a new tab has one. */
export const fieldOf = value<(page: Page | undefined) => string | undefined>("chat.field");

/** A chat as a page, to open or to drag. */
export const chatPage = (chat: string): Page => ({ kind: "chat", key: chat });
/** One chat. */
export const ChatView = part<{ chat: string; pane: string; focused: boolean; shown?: boolean }>("chat.view");

/** A control in the composer. */
export interface ComposerTool {
  /** After the button that attaches files, or before the one that sends. */
  side: "left" | "right";
  /** Lower ones stand further left. 0 if not given. The model stands at 10, how full the context is at 10 on the right. */
  order?: number;
  /** Left out on the page of a new tab. */
  needsChat?: true;
  /** `over`: the whole composer, to open something above it. `focus`: back to the field. */
  Draw: (props: { chat: string; over: ViewRef | null; focus: () => void }) => JSX.Element;
}
export const composerTools = slot<ComposerTool>("chat.composer");

/** A message of the user's. `time` is in words. */
export interface Message {
  text: string;
  time: string;
}
/** Words that whoever draws a part puts where they like: they stay as they are to select, quote, search and zoom.
 * `ink`: another colour. */
type Words = (props: { ink?: string }) => JSX.Element;
/** `ghost`: the agent has not read it. */
export interface Bubbled extends Message {
  Words: Words;
  id: string;
  entry?: number;
  chat: string;
  pane: string;
  ghost?: boolean;
}
/** What is around the words of the user's. Selecting them and the menu work on all of it, whatever draws it. */
export const Bubble = part<Bubbled>("chat.bubble");
/** What stands beside a message of the user's. */
export const beside = slot<(message: Message) => string>("chat.beside");

/** What the agent did between two things it said. `going`: it is not done. */
export const WorkLine = part<{ steps: Work[]; going: boolean; retry?: string; pane: string }>("chat.work");
/** A step that stands on its own, such as sent files or a compaction, if nobody has a view for its kind. */
export const OwnStep = part<{ step: Step }>("chat.step");
export const stepViews = slot<StepView>("chat.steps");
export interface StepView {
  kind: Step["kind"];
  Draw: (props: { step: Step }) => JSX.Element;
}
/** How a tool is called in the list of what was done. */
export const toolLooks = slot<ToolLook>("chat.tools");
export interface ToolLook {
  tool: string;
  name: string;
  icon: IconName;
  /** What it is about is a title or a name, and not code. */
  words?: boolean;
}
/** A call of a tool that stands on its own, as a card, and not among what was done. */
export const toolCards = slot<ToolCard>("chat.cards");
export interface ToolCard {
  tool: string;
  /** Which calls have a card. `args` grow while the agent still writes them. One that failed has none. */
  when: (args: Record<string, unknown>) => boolean;
  Draw: (props: { call: Call }) => JSX.Element;
}
/** What the agent asked of a tool, and what came of it. */
export interface Call {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  /** Undefined until it is done. `details`: what the tool gave besides the text for the agent. */
  result?: { text: string; details?: unknown };
}
/** What goes on in a chat, in words beside its title. */
export const Doing = part<{ chat: string }>("chat.doing");
/** What else may go on while the chat itself does nothing. */
export const alsoDoing = slot<(chat: string) => { what: string; since?: number } | undefined>("chat.also");
/** A message in a channel. */
export const PostView = part<{ post: Post; follows: boolean; chat: string; pane: string }>("chat.post");

/** The answer that ended a turn, in Markdown. */
export interface Answer {
  text: string;
  /** How long the agent worked for it, if known. */
  seconds?: number;
}
/** What is around the words of an answer. `writing`: the agent is not done. */
export const AnswerBody = part<{ text: string; writing: boolean; chat: string; pane: string; Words: Words }>("chat.answer-body");
/** The line under it. `hovered`: the pointer is on the answer, which is when the built-in line shows all of it. */
export const AnswerFoot = part<{
  answer: Answer;
  hovered: boolean;
  /** "worked for 12s" */
  worked: string;
  /** The model if it is another one than now, and how fast it was. Or "". */
  speed: string;
  /** "13:04" */
  time: string;
  /** What is in `foot`. */
  Notes: () => JSX.Element;
  Copy: () => JSX.Element;
  Fork: () => JSX.Element;
}>("chat.answer-foot");
/** What stands in that line. */
export const foot = slot<Foot>("chat.foot");
export interface Foot {
  /** Nothing is shown for "". */
  label: (answer: Answer) => string;
  onPress?: (answer: Answer) => void;
}
/** The last answer in the current chat. */
export const answer = value<Answer>("chat.answer");
