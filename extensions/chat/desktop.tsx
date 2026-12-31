import { computed, effect, Text, untracked } from "nsh";
import { currentWindow } from "nsh/desktop";
import { all, type Command, commands, covers, current, extension, frontWindow, keysFor, open, over, pages } from "tau";
import { elapsed, setZoom, zoomBy } from "tau/lines";
import { INK, CHAT } from "tau/look";
import * as M from "tau/models";
import { answerOf, isWorking, type Step } from "tau/transcript";
import * as S from "tau/workspace";
import * as C from "./actions";
import { ChatView as Drawn, rests } from "./ChatView";
import { actions, alsoDoing, answer, AnswerBody, AnswerFoot, archived, Bubble, chatIn, chatInfo, chatPage, chats, ChatView, Doing, fieldOf, items, OwnStep, PostView, usage, WorkLine, workingUnder } from "./contract";
import { loadDrafts, stopRun } from "./Field";
import { findOf, openFind, step as stepFind } from "./find";
import { allArchived, allChats, chatOf, followEyes, followHome, helpersOf, home, infoOf, viewOf } from "./home";
import { openLink } from "./links";
import { detailOf, runningTurn, toggleDetail, transcriptOf } from "./live";
import { Opener } from "./Opener";
import { PostView as OwnPost } from "./Post";
import { ends, moves } from "./reading";
import { OwnBubble, OwnFoot } from "./Turn";
import { copyPhoto } from "./taking";
import { photo, Viewer } from "./Viewer";
import { Run } from "./Work";

const at = (w: string) => chatIn(current(w));
const chat = (w: string) => chatOf(at(w) ?? "") !== undefined;
const pane = (w: string) => S.tab(w).focus;
const on = (f: (view: string, w: string) => void) => (w: string) => {
  const view = at(w);
  if (view) f(view, w);
};
const COMMANDS: Command[] = [
  { id: "find", title: "Find in Chat…", order: 46, pane: true, keys: "mod+f", more: true, can: chat, run: (w) => openFind(pane(w)) },
  // It has no shortcut of its own, as that is any field's for Copy.
  { id: "copy-photo", title: "Copy Photo", order: 900, hidden: true, can: (w) => photo()?.w === w, run: () => copyPhoto(photo()!.files[photo()!.at], photo()!.view) },
  { id: "find-next", title: "Find Next", order: 46.1, pane: true, keys: "mod+g", can: (w) => !!findOf(pane(w)), run: (w) => stepFind(pane(w), 1) },
  { id: "find-previous", title: "Find Previous", order: 46.2, pane: true, keys: "shift+mod+g", can: (w) => !!findOf(pane(w)), run: (w) => stepFind(pane(w), -1) },
  // A chord, so a stray key cannot end an hour's work.
  { id: "stop", title: "Stop", order: 44, pane: true, keys: "shift+escape", can: (w) => !!runningTurn(at(w) ?? ""), run: on(stopRun) },
  { id: "every-step", title: "Show Every Step", order: 45, pane: true, keys: "shift+mod+e", can: chat, run: (w) => toggleDetail(pane(w)) },
  { id: "previous-message", title: "Previous Message", order: 47, pane: true, keys: "mod+pageup", repeats: true, can: chat, run: (w) => moves.get(pane(w))?.message(-1) },
  { id: "next-message", title: "Next Message", order: 48, pane: true, keys: "mod+pagedown", repeats: true, can: chat, run: (w) => moves.get(pane(w))?.message(1) },
  { id: "page-up", title: "Scroll Page Up", order: 49, pane: true, keys: "pageup", repeats: true, can: chat, run: (w) => moves.get(pane(w))?.page(-1) },
  { id: "page-down", title: "Scroll Page Down", order: 50, pane: true, keys: "pagedown", repeats: true, can: chat, run: (w) => moves.get(pane(w))?.page(1) },
  { id: "top", title: "Scroll to Top", order: 51, pane: true, keys: "home", repeats: true, can: chat, run: (w) => moves.get(pane(w))?.top() },
  { id: "bottom", title: "Scroll to Bottom", order: 52, pane: true, keys: "end", repeats: true, can: chat, run: (w) => ends.get(pane(w))?.() },
  { id: "pin", title: "Pin Chat", order: 24, pane: true, finds: "Unpin Favorite Star", can: chat, run: on((view) => C.togglePin(view)) },
  { id: "unread", title: "Mark as Unread", order: 10, keys: "alt+mod+u", can: chat, run: on((view) => C.toggleUnread(view)) },
  { id: "read-all", title: "Mark All as Read", order: 11, finds: "Clear Unread", run: () => home()?.readAll() },
  { id: "archive", title: "Archive Chat", order: 25, keys: "shift+mod+a", finds: "Delete Chat", can: chat, run: C.archiveHere },
  { id: "copy-link", title: "Copy Chat Link", order: 26, pane: true, can: chat, run: on((view) => C.copyLink(view)) },
  { id: "zoom-in", title: "Zoom In", order: 57, keys: "mod+plus", run: () => zoomBy(1) },
  { id: "zoom-in-too", title: "Zoom In", order: 57, keys: "shift+mod+plus", hidden: true, run: () => zoomBy(1) },
  { id: "zoom-out", title: "Zoom Out", order: 58, keys: "mod+minus", run: () => zoomBy(-1) },
  { id: "zoom-off", title: "Actual Size", order: 59, keys: "mod+0", run: () => setZoom(1) },
];
const CLOSES = ["panes/close", "tabs/close"];

export default extension((tau) => {
  followHome();
  followEyes();
  let read = false;
  effect(() => {
    // What was written stands in the fields before anything is typed.
    if (home() && !read) read = true, void untracked(loadDrafts);
  });

  tau.provide(chats, allChats);
  tau.provide(archived, allArchived);
  tau.provide(chatInfo, () => infoOf);
  tau.provide(workingUnder, () => helpersOf);
  tau.provide(fieldOf, () => (page) => (page?.kind === "chat" || page?.kind === "new" ? viewOf(page) : undefined));
  tau.provide(items, () => (chat) => transcriptOf(chat).items);
  tau.provide(usage, () => (chat) => transcriptOf(chat).usage);
  tau.provide(answer, () => {
    const turn = transcriptOf(chatIn(current()) ?? "").items.findLast((i) => i.kind === "turn" && !!i.ended);
    const last = turn?.kind === "turn" ? answerOf(turn)?.markdown.trim() : undefined;
    return last ? { text: last, seconds: turn?.kind === "turn" ? turn.ended?.seconds : undefined } : undefined;
  });
  const mark = (view: string, marks: Record<string, unknown>) => void chatOf(view)?.link.mark(chatOf(view)!.id, marks);
  tau.provide(actions, () => ({
    rename: C.rename,
    archive: C.archive,
    unarchive: (view) => mark(view, { archived: false }),
    pin: (view, on) => mark(view, { pinned: on ? Date.now() : false }),
    mark: (view, unread) => mark(view, { unread }),
    readAll: () => home()?.readAll(),
    stop: (view) => stopRun(view),
    compact: C.compact,
    runOn: C.runOn,
    openLink: (url) => openLink(url),
    openFound(view, found, query) {
      open(chatPage(view));
      if (found?.entryId !== undefined) openFind(untracked(() => pane(frontWindow())), query, found.entryId);
    },
  }));

  for (const c of COMMANDS) tau.add(commands, c);
  // With a photo open, any command closes it first, and Close closes nothing else.
  tau.add(covers, (command, w) => {
    if (photo()?.w !== w || command === "chat/copy-photo") return false;
    photo.set(null);
    return CLOSES.includes(command);
  });
  tau.add(over, () => {
    const w = currentWindow().id;
    return <Viewer w={w} />;
  });

  tau.add(pages, {
    kind: "chat",
    title: (chat) => infoOf(chat)?.title,
    icon: (chat) => (infoOf(chat)?.kind === "channel" ? "hash" : "chatTab"),
    what: (chat) => (infoOf(chat)?.archived ? "archived" : infoOf(chat)?.kind === "subagent" ? "subagent" : undefined),
    state: (chat) => {
      const c = infoOf(chat);
      return { working: !!c?.working, unread: !!c?.unread, marked: !!c?.marked };
    },
    rename: (chat, title) => C.rename(chat, title),
    menu: (chat, _w, pane) => {
      const c = infoOf(chat);
      if (!c) return [];
      return [
        pane
          ? { label: "Show Every Step", checked: detailOf(pane) === "every", shortcut: keysFor("chat/every-step"), onSelect: () => toggleDetail(pane) }
          : { label: c.unread ? "Mark as Read" : "Mark as Unread", shortcut: keysFor("chat/unread"), onSelect: () => C.toggleUnread(chat) },
        { label: "Copy Chat Link", onSelect: () => C.copyLink(chat) },
        c.archived ? { label: "Unarchive Chat", onSelect: () => mark(chat, { archived: false }) } : { label: "Archive Chat", onSelect: () => C.archive(chat) },
      ];
    },
    Doing: (props) => <Doing chat={props.page} />,
    rests,
    Draw: (props) => <ChatView chat={props.page} pane={props.pane} focused={props.focused} shown={props.shown} />,
  });
  tau.add(pages, {
    kind: "new",
    title: () => "New Tab",
    icon: () => "newTab",
    // Its draft goes by the server too, whose key comes with the first connection.
    Draw: (props) => <Each of={[viewOf({ kind: "new", key: props.page })]} key={(view) => view}>{(view) => <Opener page={props.page} view={untracked(view)} focused={props.focused} />}</Each>,
  });
  tau.draw(ChatView, Drawn);
  tau.draw(Bubble, OwnBubble);
  tau.draw(AnswerBody, (props) => <props.Words />);
  tau.draw(AnswerFoot, OwnFoot);
  tau.draw(WorkLine, (props) => <Run steps={props.steps} going={props.going} retry={props.retry} pane={props.pane} />);
  tau.draw(OwnStep, (props) => <Text style={{ numberOfLines: 1, fontSize: CHAT.small, color: INK.quiet }}>{wordsOf(props.step)}</Text>);
  tau.draw(PostView, (props) => <OwnPost post={props.post} follows={props.follows} view={props.chat} pane={props.pane} />);
  tau.draw(Doing, (props) => {
    const now = () => {
      const last = transcriptOf(props.chat).items.at(-1);
      if (last?.kind === "compaction" && !last.done && !last.unused) return { what: "compacting", since: last.since };
      const turn = transcriptOf(props.chat).items.findLast((i) => i.kind === "turn");
      if (turn?.kind === "turn" && isWorking(turn)) return { what: "working", since: turn.started };
      return all(alsoDoing).map((f) => f(props.chat)).find(Boolean);
    };
    // Of their own, as each word of an answer asks again.
    const [what, since] = [computed(() => now()?.what), computed(() => now()?.since)];
    const running = elapsed(since);
    return (
      <If when={what()}>
        {(it) => <Text style={{ marginLeft: 8, flexShrink: 1000, minWidth: 0, fontVariant: ["tabular-nums"], textOverflow: "clip" }} class="line-clamp-1 text-[12px] text-brand">{`${it()}${running() ? ` for ${running()}` : ""}`}</Text>}
      </If>
    );
  });
});

/** Whoever has a view for it is off. */
const wordsOf = (step: Step) => (step.kind === "subagent" ? `${step.name}  ${(step.result ?? step.doing ?? step.task).replace(/\s+/g, " ")}` : step.kind);
