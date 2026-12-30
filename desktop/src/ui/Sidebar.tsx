import { effect, type JSX, Overlay, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { currentWindow } from "nsh/desktop";
import { BEHIND, BUTTON, CONTROL, DROP, ICON, INK, MENU, QUIET, SIDE, SIDEBAR, SPACE, TAB } from "../look";
import { hintOf, openPopup, popupIn } from "../commands";
import { anyUnread, doing, labelOf, linkNamed, withState } from "../server/link";
import { serverMenu, sessionMenu } from "./Menus";
import { ChatDot } from "./chat/ChatDot";
import { openSettings } from "../settings";
import * as S from "../state";
import { isNamed } from "./Chats";
import { Icon, type IconName, iconOf, PALETTE, TabIcon } from "./Icon";
import { NewsDot, Hint } from "./TitleBar";
import { tabMenu } from "./Menus";
import { type Dragged, dragged, dropped } from "./drag";
import { Clear, Input } from "./Input";
import { DragPill } from "./Dragged";
import { follower } from "./follow";
import { ready } from "../updates";
import { Update } from "./Update";

function Button(props: { icon: IconName; label: string; command?: string; x: number; y?: number; dot?: boolean; lit?: boolean; onPress?: () => void }) {
  return (
    <View
      onPress={props.onPress}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Hint label={props.label} keys={props.command && hintOf(props.command)} />}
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
      <Button icon="sidebar" label={S.sidebarShown() ? "Hide Sidebar" : "Show Sidebar"} command="Toggle Sidebar" x={SIDE.toggle} onPress={S.toggleSidebar} />
      <If when={S.sidebarShown()}>
        <Button icon="inbox" label="Show Activity" command="Show Activity" x={SIDE.buttons[0]} lit={popupIn(w) === "activity"} dot={anyUnread()} onPress={() => openPopup(w, "activity")} />
        <Button icon={PALETTE} label="Command Palette" command="Command Palette…" x={SIDE.buttons[1]} lit={popupIn(w) === "palette"} onPress={() => openPopup(w, "palette")} />
        <Button icon="plus" label="New Tab" command="New Tab" x={SIDE.buttons[2]} onPress={() => S.newTab(w)} />
      </If>
    </View>
  );
}

const landing = signal<{ session: string; before?: string } | null>(null);
const land = (w: string, e: { value: unknown }) => {
  const at = landing();
  landing.set(null);
  const { tab, view } = dropped(e.value);
  if (at && tab) S.moveTabToSession(tab, at.session, at.before);
  else if (at && view) S.tabFor(w, view, at.session, at.before);
};
const takes = (v: Dragged, s: S.Session) => (v.tab ? S.mayMove(v.tab, s.id) : v.chat?.host === s.host);
const Landing = (props: { bottom?: boolean }) => (
  <View style={{ position: "absolute", left: SIDE.inset, right: SIDE.pill.right + 8, height: 2, borderRadius: 1, backgroundColor: INK.accent, pointerEvents: "none", ...(props.bottom ? { bottom: -1 } : { top: -1 }) }} />
);

function Row(props: { session: () => S.Session; tab: () => S.Tab }) {
  const win = currentWindow();
  const w = win.id;
  const name = () => S.tabTitle(props.tab());
  const shown = () => S.session(w).id === props.session().id && S.tab(w).id === props.tab().id;
  const hovered = signal(false);
  const next = () => props.session().tabs[props.session().tabs.findIndex((t) => t.id === props.tab().id) + 1]?.id;
  const here = () => landing()?.session === props.session().id;
  return (
    <View
      onPress={() => S.show(w, props.session().id, props.tab().id)}
      dragValue={{ tab: props.tab().id }}
      dragPreview={<DragPill icon={iconOf(S.faceOf(props.tab())?.kind)} label={name().title} />}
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
        <TabIcon icon={iconOf(S.faceOf(props.tab())?.kind)} toward="up" panes={S.allPanes(props.tab()).length} drop={DROP.row} size={18} color={shown() ? INK.text : INK.soft} />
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

/** The sidebar with every session's tabs. It is always laid out at full width, and the panes slide over it when it
 * hides. */
const filter = signal<{ text: string; hosts: string[] | "online" | null }>({ text: "", hosts: null });
const isOnline = (host: string) => (linkNamed(host)?.status() ?? "online") === "online";
const picked = (host: string) => {
  const { hosts } = filter();
  return !hosts || (hosts === "online" ? isOnline(host) : hosts.includes(host));
};

function shows(session: S.Session, tab: S.Tab) {
  const f = filter();
  return picked(session.host) && (!f.text.trim() || isNamed(S.tabTitle(tab).title, f.text) || isNamed(session.name, f.text));
}

export function Sidebar() {
  const win = currentWindow();
  const w = win.id;
  const hosts = () => [...new Set(S.workspace().sessions.map((s) => s.host))];
  const sessionsOf = (host: string) => S.workspace().sessions.filter((s) => s.host === host && s.tabs.some((t) => shows(s, t)));
  const list = follower();
  const place = (id: string) => {
    let y = 0;
    for (const [i, host] of hosts().filter((h) => sessionsOf(h).length).entries()) {
      y += (i ? SIDE.hostGap : 0) + SIDE.host;
      for (const [n, s] of (folded().has(`host:${host}`) ? [] : sessionsOf(host)).entries()) {
        const top = y + (n ? SIDE.sessionGap : 0);
        y = top + (S.oneSession() ? 0 : SIDE.label);
        for (const t of tabsFolded(s) ? [] : s.tabs.filter((t) => shows(s, t))) {
          if (t.id === id) return { y, from: s.tabs[0] === t ? top : y };
          y += SIDE.row;
        }
      }
    }
  };
  effect(() => {
    const id = S.tab(w).id;
    const room = (S.windowSizes()[w]?.h ?? 900) - SIDE.top - 2 * SIDE.bottom - (ready() ? SIDE.update : 0);
    untracked(() => {
      const at = place(id);
      if (at) list.show(at.y, SIDE.row, room, at.y - at.from);
    });
  });
  return (
    <View
      desktop={{ windowDrag: true }}
      canDrop={(v) => !!dragged(v).chat && takes(dragged(v), S.session(w))}
      onDragOver={() => landing.set({ session: S.session(w).id })}
      onDragLeave={() => landing.set(null)}
      onDrop={(e) => land(w, e)}
      style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: S.area(w).x, overflow: "hidden", opacity: S.inFront(win) ? 1 : BEHIND }}
    >
      <If when={S.sidebarShown()}>
        <Scroll ref={list.ref} onScroll={list.onScroll} fadingEdgeLength={{ start: 0, end: 14 }} style={{ position: "absolute", left: 0, top: SIDE.top, bottom: 2 * SIDE.bottom + (ready() ? SIDE.update : 0), width: SIDEBAR }}>
          <If when={filter().text.trim() && !hosts().some((h) => sessionsOf(h).length)}>
            <Text style={{ paddingLeft: SIDE.inset, paddingTop: SPACE.part, fontSize: 12.5, color: INK.quiet }}>No results</Text>
          </If>
          <Each of={hosts().filter((h) => sessionsOf(h).length)} key={(h) => h}>
            {(host, at) => (
              <View style={{ marginTop: at() > 0 ? SIDE.hostGap : 0 }}>
                <Heading
                  height={SIDE.host}
                  fold={`host:${host()}`}
                  onMenu={(at) => serverMenu(w, host(), at)}
                  add={S.oneSession() ? { icon: "addTab", label: "New Tab", run: () => S.newTab(w) } : { icon: "newSession", label: "New Session", run: () => S.newSession(w, S.freshName(), host()) }}
                >
                  <Icon name={host() === "This Mac" ? "laptop" : "server"} size={18} color={INK.soft} />
                  <Text class="text-[12.5px] font-medium text-icon">{withState(host())}</Text>
                </Heading>
                <Each of={folded().has(`host:${host()}`) ? [] : sessionsOf(host())} key={(s) => s.id}>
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
                      <Each
                        of={tabsFolded(session()) ? [] : session().tabs.filter((t) => shows(session(), t))}
                        key={(t) => t.id}
                      >
                        {(tab) => <Row session={session} tab={tab} />}
                      </Each>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </Scroll>
        <If when={ready()}>
          <View style={{ position: "absolute", left: SIDE.pill.left, width: SIDEBAR - SIDE.pill.left - SIDE.pill.right, bottom: 2 * SIDE.bottom }}>
            <Update label="Relaunch to Update" height={SIDE.pill.height} />
          </View>
        </If>
      </If>
      <View style={{ position: "absolute", left: 0, width: SIDEBAR, bottom: 0, height: 2 * SIDE.bottom }}>
        <Filter hosts={hosts} />
        <If when={!S.oneSession()}>
          <Button icon="newSession" label="New Session" command="New Session" x={185} y={SIDE.bottom} onPress={() => S.newSession(w, S.freshName())} />
        </If>
        <Button icon="globe" label="Add Server" x={215.5} y={SIDE.bottom} onPress={() => openSettings("add")} />
      </View>
    </View>
  );
}

function Filter(props: { hosts: () => string[] }) {
  const open = signal(false);
  const hover = signal(false);
  const box = signal<ViewRef | null>(null);
  const wide = () => open() || hover() || filter().text !== "";
  const toggle = (h: string) => {
    const now = props.hosts().filter((x) => (x === h ? !picked(x) : picked(x)));
    filter.set({ ...filter(), hosts: now.length === props.hosts().length ? null : now });
  };
  return (
    <>
      <View
        ref={(r) => box.set(r)}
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
        <Icon name="filter" size={CONTROL.bar.icon} color={filter().hosts ? INK.accent : INK.icon} />
        <If when={open() || filter().text}>
          <Input
            autoFocus
            value={filter().text}
            placeholder="Filter"
            onChange={(e) => filter.set({ ...filter(), text: e.value })}
            class="flex-1"
          />
          <If when={filter().text}>
            <Clear onPress={() => filter.set({ ...filter(), text: "" })} />
          </If>
        </If>
        <If when={!open() && !filter().text && hover()}>
          <Text class="text-[13px] text-quiet">Filter</Text>
        </If>
      </View>
      <If when={open()}>
        <Overlay anchor={box()} placement="top" align="start" offset={FILTER.gap} onPressOutside={() => open.set(false)} onCancel={() => open.set(false)}>
        <View
          style={{
            width: FILTER.menu,
            ...MENU.panel,
          }}
          macos={{ backdrop: { material: MENU.material, blending: "withinWindow", state: "active" } }}
        >
          <HostRow icon="layers" label="All Servers" mark={!filter().hosts ? "check" : null} onPress={() => filter.set({ ...filter(), hosts: null })} />
          <HostRow icon="online" label="Online Servers" mark={filter().hosts === "online" ? "check" : null} onPress={() => filter.set({ ...filter(), hosts: "online" })} />
          <View style={{ height: 1, marginVertical: 5, marginHorizontal: MENU.pad, backgroundColor: MENU.rule }} />
          <Each of={props.hosts()}>
            {(h) => (
              <HostRow
                icon={h() === "This Mac" ? "laptop" : "server"}
                label={labelOf(h())}
                mark={picked(h()) ? "box" : "empty"}
                onPress={() => toggle(h())}
              />
            )}
          </Each>
        </View>
        </Overlay>
      </If>
    </>
  );
}

function HostRow(props: { icon: IconName; label: string; mark: "check" | "box" | "empty" | null; onPress: () => void }) {
  const lit = signal(false);
  const box = { width: 14, height: 14, borderRadius: 3.5 };
  return (
    <View
      onPress={props.onPress}
      onMouseEnter={() => lit.set(true)}
      onMouseLeave={() => lit.set(false)}
      role="button"
      accessibilityLabel={props.label}
      style={{ height: MENU.row, paddingHorizontal: MENU.pad, gap: MENU.pad, borderRadius: MENU.highlightRadius, backgroundColor: lit() ? MENU.highlight : "transparent" }}
      class="flex-row items-center"
    >
      <Icon name={props.icon} size={ICON.lead} color={lit() ? INK.on : INK.text} />
      <Text style={{ flex: 1, fontSize: 13, color: lit() ? INK.on : INK.text }}>{props.label}</Text>
      {props.mark === "check" ? <Icon name="check" size={ICON.check} color={lit() ? INK.on : INK.text} /> : null}
      {props.mark === "box" ? (
        <View style={{ ...box, backgroundColor: lit() ? INK.on : INK.accent }} class="items-center justify-center">
          <Icon name="check" size={11} color={lit() ? INK.accent : INK.on} />
        </View>
      ) : null}
      {props.mark === "empty" ? <View style={{ ...box, borderWidth: 1, borderColor: lit() ? INK.on : INK.faint }} /> : null}
    </View>
  );
}

const FILTER = { left: 10, height: CONTROL.bar.height, width: 159, menu: 198, gap: 6 };
