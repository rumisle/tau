import { keymap, untracked } from "nsh";
import { closePopup, COMMANDS, hintOf, openPopup, popup, popupIn, SWITCHER_FADE } from "../commands";
import * as C from "../chat";
import { iconOf } from "./Icon";
import { isAtWork, isUnread, chatInfo, chatOf, labelOf, linkNamed, links, titleOf, withState } from "../server/link";
import { openSettings } from "../settings";
import * as S from "../state";
import { match } from "../fuzzy";
import { clock } from "../transcript";
import { Chats, dragOf, last, whence } from "./Chats";
import { type Entry, filter, Menu } from "./Menu";

type Item = Extract<Entry, { kind: "item" }>;

function Switcher() {
  const w = S.here();
  const entries = (): Entry[] => {
    const sessions = S.workspace().sessions;
    const hosts = [...new Set(sessions.map((s) => s.host))];
    const out: Entry[] = [];
    let n = 0;
    for (const host of hosts) {
      if (host) out.push({ kind: "section", label: withState(host), icon: host === "This Mac" ? "laptop" : "server", act: S.oneSession() ? undefined : { label: "New Session", icon: "newSession", run: () => S.newSession(w, S.freshName(), host) } });
      for (const s of sessions.filter((s) => s.host === host)) {
        n++;
        out.push({
          kind: "item",
          label: s.name,
          checked: s.id === S.session(w).id,
          shortcut: n <= 9 ? keymap.label(`mod+${n}`) : undefined,
          run: () => S.selectSession(w, s.id),
        });
      }
    }
    out.push({ kind: "rule" });
    out.push({ kind: "item", label: "New Session", icon: "newSession", shortcut: S.oneSession() ? undefined : hintOf("New Session"), run: () => S.newSession(w, S.freshName()) });
    out.push({ kind: "rule" });
    out.push({ kind: "item", label: "Add Server…", icon: "globe", run: () => openSettings("add") });
    return out;
  };
  const sessions = S.workspace().sessions;
  keymap.bind(
    Object.fromEntries(
      sessions.slice(0, 9).map((s, i) => [`mod+${i + 1}`, () => (closePopup(), S.selectSession(w, s.id))]),
    ),
    { when: "always" },
  );
  return (
    <Menu
      entries={(q) => {
        const found = filter(entries(), q);
        const name = q.trim();
        return found.length || !name ? found : [{ kind: "item", label: `New Session “${name}”`, icon: "newSession", run: () => S.newSession(w, name) }];
      }}
      placeholder="Filter or create"
      marks
      left={82}
      top={ACTIVITY.top}
      width={240}
      onClose={closePopup}
      closing={() => !!popup()?.closing}
      fade={SWITCHER_FADE}
    />
  );
}

const FOUND = 8;

function Palette(props: { width: number }) {
  const w = S.here();
  const listed = COMMANDS.filter((c) => !c.hidden && (!c.can || c.can(w)));
  const command = (c: (typeof COMMANDS)[number]): Item => ({
    kind: "item",
    label: c.label,
    shortcut: c.label === "New Session" && S.oneSession() ? undefined : hintOf(c.label),
    more: c.more,
    run: () => c.run(w),
  });
  const tabs = (): Item[] =>
    S.workspace().sessions.flatMap((s) =>
      s.tabs.map((t) => ({
        kind: "item" as const,
        label: S.tabTitle(t).title,
        tab: { icon: iconOf(S.faceOf(t)?.kind), panes: S.allPanes(t).length, detail: S.oneSession() ? labelOf(s.host) : `${labelOf(s.host)} › ${s.name}`, detailIcon: s.host === "This Mac" ? ("laptop" as const) : ("server" as const) },
        checked: S.tab(w).id === t.id,
        run: () => S.show(w, s.id, t.id),
      })),
    );
  const sessions = (): Item[] =>
    S.workspace().sessions.map((s) => ({
      kind: "item" as const,
      label: s.name,
      icon: s.host === "This Mac" ? ("laptop" as const) : ("server" as const),
      checked: S.session(w).id === s.id,
      run: () => S.selectSession(w, s.id),
    }));
  /** Commands found by other words are listed after those found by name. */
  const byOther = (item: Item, query: string) => {
    const finds = COMMANDS.find((c) => c.label === item.label)?.finds;
    const m = finds && query.trim().length > 2 && match(finds, query);
    return m && m.hit ? { score: m.score - 1500, hit: null } : null;
  };
  const search = (query: string): Entry[] => {
    if (!query.trim()) {
      return listed.map(command);
    }
    const groups = [
      { label: "Pane", items: listed.filter((c) => c.group === "Pane").map(command) },
      { label: "Commands", items: listed.filter((c) => !c.group).map(command) },
      { label: "Tabs", items: tabs() },
      { label: "Sessions", items: S.oneSession() ? [] : sessions() },
    ]
      .map((g) => {
        const found = g.items
          .map((item, i) => ({ item, i, m: match(item.label, query) ?? byOther(item, query) }))
          .filter((x) => x.m !== null)
          .sort((a, b) => b.m!.score - a.m!.score || a.i - b.i)
          .slice(0, FOUND);
        return { label: g.label, found, best: found[0]?.m!.score ?? -Infinity };
      })
      .filter((g) => g.found.length)
      .sort((a, b) => b.best - a.best);
    return groups.flatMap((g): Entry[] => [{ kind: "section", label: g.label }, ...g.found.map((x) => ({ ...x.item, hit: x.m!.hit }))]);
  };
  return (
    <Menu
      entries={search}
      footer={[{ label: "Action", keys: "↩" }]}
      placeholder="Search commands and tabs"
      hint="No results"
      left={(props.width - 328) / 2}
      top={77}
      width={328}
      onClose={() => popup.set(null)}
    />
  );
}

function Rename(props: { width: number; current: () => string; restore?: string; hint?: string; onRename: (name: string | null, target: string | undefined) => void }) {
  const restore = props.restore;
  const now = untracked(props.current);
  const target = popup()?.target;
  return (
    <Menu
      entries={() => (restore ? [{ kind: "item", label: restore, run: () => props.onRename(null, target) }] : [])}
      placeholder="Name"
      initial={now}
      hint={props.hint}
      left={(props.width - 320) / 2}
      top={77}
      width={320}
      onClose={() => popup()?.target === target && popup.set(null)}
      onCreate={(name) => name !== now && props.onRename(name, target)}
    />
  );
}

function Activity(props: { width: number }) {
  const w = S.here();
  const chats = () => links().flatMap((l) => l.chats().map((d) => ({ l, d }))).sort((a, b) => (b.d.last?.timestamp ?? 0) - (a.d.last?.timestamp ?? 0));
  const entries = (q: string): Entry[] => {
    const words = q.trim().toLowerCase();
    const group = (label: string, items: Item[], act?: { label: string; run: () => void }): Entry[] => {
      const found = items.filter((i) => i.label.toLowerCase().includes(words));
      return found.length ? [{ kind: "section", label, act }, ...found] : [];
    };
    const item = ({ l, d }: ReturnType<typeof chats>[number]): Item => ({
      kind: "item",
      label: titleOf(d),
      line: last(d),
      shortcut: whence(l, d.last?.timestamp),
      chat: { working: isAtWork(l, d), unread: isUnread(l, d) },
      drag: dragOf(l, d),
      run: () => S.bring(w, chatInfo(l, d), l.name),
    });
    const unread = chats().filter((x) => !isAtWork(x.l, x.d) && isUnread(x.l, x.d)).map(item);
    return [
      ...group("Working", chats().filter((x) => isAtWork(x.l, x.d)).map(item)),
      ...group("Unread", unread, words || unread.length < 2 ? undefined : { label: "Mark All as Read", run: () => links().forEach((l) => l.readAll()) }),
    ];
  };
  return (
    <Menu
      entries={entries}
      placeholder="Filter"
      hint="No activity"
      fieldBelow
      unlit
      left={S.chrome(w) === "sidebar" ? ACTIVITY.left : props.width - ACTIVITY.right - ACTIVITY.width}
      top={ACTIVITY.top}
      width={ACTIVITY.width}
      onClose={() => popup.set(null)}
    />
  );
}

const ACTIVITY = { width: 340, top: 44, right: 75, left: 126 };

export function Popups(props: { width: () => number }) {
  const w = S.here();
  return (
    <>
      <If when={popupIn(w) === "switcher"}>
        <Switcher />
      </If>
      <If when={popupIn(w) === "palette"}>
        <Palette width={props.width()} />
      </If>
      <If when={popupIn(w) === "chats"}>
        <Chats width={props.width()} />
      </If>
      <If when={popupIn(w) === "archived"}>
        <Chats width={props.width()} archived />
      </If>
      <If when={popupIn(w) === "activity"}>
        <Activity width={props.width()} />
      </If>
      <If when={popupIn(w) === "renameTab"}>
        <Rename
          width={props.width()}
          current={() => S.tabTitle(S.session(w).tabs.find((t) => t.id === popup()?.target) ?? S.tab(w)).title}
          restore={S.session(w).tabs.find((t) => t.id === popup()?.target)?.title ? "Restore Default Title" : undefined}
          onRename={(name, t) => {
            // Renaming a tab that is a single chat renames the chat, on every device.
            const chat = S.session(w).tabs.filter((x) => x.id === t).flatMap((x) => (C.soleChat(x) ? [x.views[x.focus]] : []))[0];
            if (chat && name) C.rename(chat, name);
            else if (t) S.renameTab(w, t, name);
          }}
        />
      </If>
      <If when={popupIn(w) === "renamePane"}>
        <Rename
          width={props.width()}
          current={() => S.paneTitle(S.tab(w), popup()?.target ?? S.tab(w).focus)}
          restore={S.tab(w).titles?.[popup()?.target ?? S.tab(w).focus] ? "Restore Default Title" : undefined}
          onRename={(name, t) => {
            const view = t && S.tab(w).views[t];
            if (view && name && chatOf(view)) C.rename(view, name);
            else if (t) S.renamePane(w, t, name);
          }}
        />
      </If>
      <If when={popupIn(w) === "renameServer"}>
        <Rename
          width={props.width()}
          current={() => labelOf(popup()?.target ?? "")}
          restore="Restore Default Name"
          onRename={(name, host) => linkNamed(host ?? "")?.know({ label: name?.trim() || undefined })}
        />
      </If>
      <If when={popupIn(w) === "renameSession"}>
        <Rename width={props.width()} current={() => S.session(w).name} hint="Session name" onRename={(name) => name && S.renameSession(w, name)} />
      </If>
    </>
  );
}
