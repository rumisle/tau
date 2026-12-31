// The tabs at the side, in place of those over the window.

import { effect, type JSX, Scroll, signal, Text, untracked, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { all, hintFor, openSettings, runCommand } from "tau";
import { DragPill, Hint } from "tau/lines";
import { BEHIND, BUTTON, CONTROL, DROP, INK, QUIET, SIDE, SIDEBAR, SPACE, TAB } from "tau/look";
import { isNamed } from "tau/match";
import { GAP } from "tau/tree";
import { ChatDot, Clear, follower, Icon, type IconName, Input, TabIcon } from "tau/ui";
import * as S from "tau/workspace";
import { type Dragged, dragged } from "tau/workspace";
import { barButtons, barNotes } from "./contract";
import { barMenu, sessionMenu, tabMenu } from "./menus";
import { doing, serverWords, sidebarShown, titleOf, toggleSidebar } from "./state";
import { NewsDot } from "./TitleBar";

function Button(props: { icon: IconName; label: string; command?: string; x: number; y?: number; dot?: boolean; lit?: boolean; onPress?: () => void }) {
  return (
    <View
      onPress={props.onPress}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Hint label={props.label} keys={props.command && hintFor(props.command)} />}
      style={{ position: "absolute", left: props.x - 15, top: (props.y ?? SIDE.line) - 15, width: CONTROL.bar.height, height: CONTROL.bar.height, borderRadius: CONTROL.bar.height / 2, backgroundColor: props.lit ? QUIET.held.backgroundColor : QUIET.rest }}
      hoverStyle={props.lit ? {} : QUIET.hover}
      activeStyle={QUIET.held}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={CONTROL.bar.icon} color={INK.icon} />
      <If when={props.dot}>
        <NewsDot />
      </If>
    </View>
  );
}

export function SideBar() {
  const win = currentWindow();
  const w = win.id;
  return (
    <View
      desktop={{ windowDrag: true }}
      style={{ position: "absolute", left: 0, top: 0, width: SIDEBAR, height: SIDE.top, zIndex: 3, opacity: S.inFront(win) ? 1 : BEHIND }}
    >
      <Button icon="sidebar" label={sidebarShown() ? "Hide Sidebar" : "Show Sidebar"} command="tabs/sidebar" x={SIDE.toggle} onPress={toggleSidebar} />
      <If when={sidebarShown()}>
        <Each of={all(barButtons).slice(-2)}>{(b, i) => <Button icon={b().icon} label={b().label} command={b().command} lit={b().lit?.(w)} dot={b().dot?.()} x={SIDE.buttons[i() + 2 - all(barButtons).slice(-2).length]} onPress={() => runCommand(b().command, w)} />}</Each>
        <Button icon="plus" label="New Tab" command="tabs/new" x={SIDE.buttons[2]} onPress={() => S.newTab(w)} />
      </If>
    </View>
  );
}

const landing = signal<{ session: string; before?: string } | null>(null);
const land = (w: string, e: { value: unknown }) => {
  const at = landing();
  landing.set(null);
  const { tab, page } = dragged(e.value);
  if (at && tab) S.moveTabToSession(tab, at.session, at.before);
  else if (at && page) S.tabFor(w, page, at.session, at.before);
};
const takes = (v: Dragged, s: S.Session) => (v.tab ? S.mayMove(v.tab, s.id) : !!v.page && !v.beside);
const Landing = (props: { bottom?: boolean }) => (
  <View style={{ position: "absolute", left: SIDE.inset, right: SIDE.pill.right + 8, height: 2, borderRadius: 1, backgroundColor: INK.accent, pointerEvents: "none", ...(props.bottom ? { bottom: -1 } : { top: -1 }) }} />
);

function Row(props: { session: () => S.Session; tab: () => S.Tab }) {
  const win = currentWindow();
  const w = win.id;
  const name = () => titleOf(props.tab());
  const shown = () => S.session(w).id === props.session().id && S.tab(w).id === props.tab().id;
  const hovered = signal(false);
  const next = () => props.session().tabs[props.session().tabs.findIndex((t) => t.id === props.tab().id) + 1]?.id;
  const here = () => landing()?.session === props.session().id;
  return (
    <View
      onPress={() => S.show(w, props.session().id, props.tab().id)}
      dragValue={{ tab: props.tab().id }}
      dragPreview={<DragPill icon={S.iconOf(S.faceOf(props.tab()))} label={name().title} />}
      canDrop={(v) => takes(dragged(v), props.session())}
      onDragOver={(e) => landing.set({ session: props.session().id, before: e.y > e.height / 2 ? next() : props.tab().id })}
      onDragLeave={() => landing.set(null)}
      onDrop={(e) => land(w, e)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onAuxClick={(e) => e.button === "middle" && S.closeTabIn(w, props.session().id, props.tab().id)}
      onContextMenu={(e) => S.session(w).id === props.session().id && tabMenu(w, props.tab().id, e.pagePosition)}
      role="tab"
      accessibilityState={{ selected: shown() }}
      accessibilityLabel={name().title}
      style={{ height: SIDE.row, justifyContent: "center" }}
    >
      <If when={shown() || hovered()}>
        <View
          style={{
            position: "absolute",
            left: SIDE.pill.left,
            right: SIDE.pill.right,
            top: (SIDE.row - SIDE.pill.height) / 2,
            height: SIDE.pill.height,
            borderRadius: SIDE.pill.height / 2,
            borderCurve: "circular",
            ...(shown() ? S.inFront(win) ? TAB.selected : TAB.behind : { backgroundColor: SIDE.hovered }),
          }}
        />
      </If>
      <View style={{ paddingLeft: SIDE.inset, paddingRight: SIDE.pill.right + (hovered() ? 30 : 8), gap: 9.5 }} class="flex-row items-center">
        <TabIcon icon={S.iconOf(S.faceOf(props.tab()))} toward="up" panes={S.allPanes(props.tab()).length} drop={DROP.row} size={18} color={shown() ? INK.text : INK.soft} />
        <Text class="line-clamp-1 flex-1 text-[13px]">
          <Text class={shown() || hovered() ? "text-ink" : "text-strong"}>{name().title}</Text>
          <Text class="text-quiet">{name().kind ? ` ${name().kind}` : ""}</Text>
        </Text>
        <If when={!hovered()}>
          <ChatDot working={doing(props.tab()).working} unread={doing(props.tab()).unread && !shown()} />
        </If>
      </View>
      <If when={hovered() && (props.session().tabs.length > 1 || S.workspace().sessions.length > 1 || S.canClose(w))}>
        <Action icon="x" label="Close Tab" x={SIDE.actions[1]} onPress={() => S.closeTabIn(w, props.session().id, props.tab().id)} />
      </If>
      <If when={here() && landing()!.before === props.tab().id}>
        <Landing />
      </If>
      <If when={here() && !landing()!.before && !next()}>
        <Landing bottom />
      </If>
    </View>
  );
}

function Action(props: { icon: IconName; label: string; x: number; up?: number; onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      role="button"
      accessibilityLabel={props.label}
      style={{ position: "absolute", left: props.x - 10, top: "50%", marginTop: -10 - (props.up ?? 0), width: 20, height: 20, borderRadius: 10 }}
      hoverStyle={QUIET.held}
      activeStyle={BUTTON.held}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={props.icon === "x" ? 14 : 15} color={INK.icon} />
    </View>
  );
}

const folded = signal<Set<string>>(new Set());
const tabsFolded = (s: S.Session) => !S.oneSession() && folded().has(`session:${s.id}`);
const fold = (key: string) => {
  const next = new Set(folded());
  next.has(key) ? next.delete(key) : next.add(key);
  folded.set(next);
};

function Heading(props: { onMenu?: (at: { x: number; y: number }) => void; add: { icon: IconName; label: string; run: () => void }; fold: string; children: JSX.Element; height: number; top?: number }) {
  const hovered = signal(false);
  return (
    <View
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={() => fold(props.fold)}
      onContextMenu={(e) => props.onMenu?.(e.pagePosition)}
      style={{ height: props.height, paddingLeft: SIDE.inset, paddingTop: props.top ?? 0, gap: 9.5 }}
      class={props.top ? "" : "flex-row items-center"}
    >
      {props.children}
      <If when={hovered()}>
        <Action icon={props.add.icon} label={props.add.label} x={SIDE.actions[0]} up={props.top ? 2 : 0} onPress={props.add.run} />
      </If>
      <If when={hovered() || folded().has(props.fold)}>
        <View style={{ position: "absolute", left: SIDE.actions[1] - 10, top: 0, bottom: props.top ? 4 : 0, width: 20 }} class="items-center justify-center">
          <Icon name={folded().has(props.fold) ? "chevron" : "chevronDown"} size={14} color={INK.icon} />
        </View>
      </If>
    </View>
  );
}

const filter = signal("");
const shows = (session: S.Session, tab: S.Tab) => !filter().trim() || isNamed(S.tabTitle(tab), filter()) || isNamed(session.name, filter());
const notes = () => all(barNotes).filter((n) => n.shown());

/** Every session's tabs. It is always laid out at full width, and the panes slide over it when it hides. */
export function Sidebar() {
  const win = currentWindow();
  const w = win.id;
  const sessions = () => S.workspace().sessions.filter((s) => s.tabs.some((t) => shows(s, t)));
  const low = () => (notes().length ? SIDE.update : 0);
  const list = follower();
  const place = (id: string) => {
    let y = SIDE.host;
    for (const [n, s] of (folded().has("server") ? [] : sessions()).entries()) {
      const top = y + (n ? SIDE.sessionGap : 0);
      y = top + (S.oneSession() ? 0 : SIDE.label);
      for (const t of tabsFolded(s) ? [] : s.tabs.filter((t) => shows(s, t))) {
        if (t.id === id) return { y, from: s.tabs[0] === t ? top : y };
        y += SIDE.row;
      }
    }
  };
  effect(() => {
    const id = S.tab(w).id;
    const room = (S.windowSizes()[w]?.h ?? 900) - SIDE.top - 2 * SIDE.bottom - low();
    untracked(() => {
      const at = place(id);
      if (at) list.show(at.y, SIDE.row, room, at.y - at.from);
    });
  });
  return (
    <View
      desktop={{ windowDrag: true }}
      canDrop={(v) => !!dragged(v).page && takes(dragged(v), S.session(w))}
      onDragOver={() => landing.set({ session: S.session(w).id })}
      onDragLeave={() => landing.set(null)}
      onDrop={(e) => land(w, e)}
      style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: sidebarShown() ? SIDEBAR : GAP, overflow: "hidden", opacity: S.inFront(win) ? 1 : BEHIND }}
    >
      <If when={sidebarShown()}>
        <Scroll ref={list.ref} onScroll={list.onScroll} fadingEdgeLength={{ start: 0, end: 14 }} style={{ position: "absolute", left: 0, top: SIDE.top, bottom: 2 * SIDE.bottom + low(), width: SIDEBAR }}>
          <If when={filter().trim() && !sessions().length}>
            <Text style={{ paddingLeft: SIDE.inset, paddingTop: SPACE.part, fontSize: 12.5, color: INK.quiet }}>No results</Text>
          </If>
          <Heading height={SIDE.host} fold="server" onMenu={(at) => barMenu(w, at)} add={S.oneSession() ? { icon: "addTab", label: "New Tab", run: () => S.newTab(w) } : { icon: "newSession", label: "New Session", run: () => S.newSession(w, S.freshName()) }}>
            <Icon name="server" size={18} color={INK.soft} />
            <Text class="text-[12.5px] font-medium text-icon">{serverWords()}</Text>
          </Heading>
          <Each of={folded().has("server") ? [] : sessions()} key={(s) => s.id}>
            {(session, n) => (
              <View style={{ marginTop: n() > 0 ? SIDE.sessionGap : 0 }}>
                <If when={!S.oneSession()}>
                  <Heading
                    height={SIDE.label}
                    top={4}
                    onMenu={(at) => sessionMenu(w, session().id, at)}
                    fold={`session:${session().id}`}
                    add={{ icon: "addTab", label: "New Tab", run: () => S.newTabIn(w, session().id) }}
                  >
                    <Text class="text-[11px] font-semibold leading-[13px] text-quiet">{session().name}</Text>
                  </Heading>
                </If>
                <Each of={tabsFolded(session()) ? [] : session().tabs.filter((t) => shows(session(), t))} key={(t) => t.id}>
                  {(tab) => <Row session={session} tab={tab} />}
                </Each>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
      <View style={{ position: "absolute", left: 0, width: SIDEBAR, bottom: 0, height: 2 * SIDE.bottom }}>
        <If when={notes().length}>
          <View style={{ position: "absolute", left: SIDE.pill.left, width: SIDEBAR - SIDE.pill.left - SIDE.pill.right, bottom: 2 * SIDE.bottom }}>
            <Each of={notes()}>{(n) => untracked(n).Draw({ side: true })}</Each>
          </View>
        </If>
        <Filter />
        <If when={!S.oneSession()}>
          <Button icon="newSession" label="New Session" command="tabs/new-session" x={185} y={SIDE.bottom} onPress={() => S.newSession(w, S.freshName())} />
        </If>
        <Button icon="globe" label="Server Settings" x={215.5} y={SIDE.bottom} onPress={() => openSettings("server")} />
      </View>
    </View>
  );
}

function Filter() {
  const open = signal(false);
  const hover = signal(false);
  const wide = () => open() || hover() || filter() !== "";
  return (
    <View
      onPress={() => open.set(true)}
      onMouseEnter={() => hover.set(true)}
      onMouseLeave={() => hover.set(false)}
      role="button"
      accessibilityLabel="Filter"
      style={{
        position: "absolute",
        left: FILTER.left,
        top: SIDE.bottom - FILTER.height / 2,
        height: FILTER.height,
        width: wide() ? FILTER.width : FILTER.height,
        borderRadius: FILTER.height / 2,
        backgroundColor: wide() ? QUIET.hover.backgroundColor : QUIET.rest,
        paddingLeft: (FILTER.height - CONTROL.bar.icon) / 2,
        paddingRight: SPACE.part,
        gap: SPACE.near,
      }}
      class="flex-row items-center"
    >
      <Icon name="filter" size={CONTROL.bar.icon} color={INK.icon} />
      <If when={open() || filter()}>
        <Input autoFocus value={filter()} placeholder="Filter" onChange={(e) => filter.set(e.value)} onBlur={() => open.set(false)} class="flex-1" />
        <If when={filter()}>
          <Clear onPress={() => filter.set("")} />
        </If>
      </If>
      <If when={!open() && !filter() && hover()}>
        <Text class="text-[13px] text-quiet">Filter</Text>
      </If>
    </View>
  );
}

const FILTER = { left: 10, height: CONTROL.bar.height, width: 159 };
