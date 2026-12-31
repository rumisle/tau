// The settings window. It belongs to the core, so that an extension that breaks can always be turned off here.

import { computed, effect, ErrorBoundary, type JSX, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { currentWindow, Window } from "nsh/desktop";
import { BEHIND, INK, LETTERS, OFF, QUIET, RADIUS, RAISED, RULE, SPACE } from "../ui/look";
import { front as noticeIn } from "../ui/notice";
import type { Status } from "../server/connection";
import { MAC } from "../system";
import { Badge, lively, Search, SET, Sheet, SIDE } from "../ui/parts";
import { slot } from "../contract";
import { type Extension, fail, inside } from "../extensions/extension";
import { Notice } from "../windows/Notice";
import { ExtensionsPage, GeneralPage, ServerPage } from "./pages";
import { canStep, go, type Place, place, settingsOpen, step, titles } from "./places";
import { server } from "../server/server";
import { Shortcuts, ShortcutsMenu } from "./shortcuts";
import * as S from "../windows/state";
import { Icon, type IconName, windowButtons } from "../ui/controls";

/** A page of settings that an extension brings. It is gone to by the extension's name. */
export interface SettingsPage {
  title: string;
  icon: IconName;
  /** The two colours of its icon, from top to bottom. */
  tint: [string, string];
  /** Among what the server has, and not what this app has. */
  of?: "server";
  /** The lower come first, and those without one last. */
  order?: number;
  /** It is not in the list, but opened from this page. */
  under?: string;
  /** What else is found in it. */
  finds?: string[];
  /** `item`: what is open in it (`go` in "tau/settings"). */
  Draw: (props: { item?: string }) => JSX.Element;
}
export const settingsPages = slot<SettingsPage>("tau.settings");
/** Settings on one of the core's pages. Those with one title are one group there. */
export interface SettingsGroup {
  page: "general" | "server";
  title: string;
  /** Under the title. */
  words?: string;
  /** A heading. Such things stand beside each other, above the rows of their group. */
  beside?: string;
  /** The lower come first. */
  order: number;
  finds: string[];
  /** Rows, or what stands under `beside`. */
  Draw: () => JSX.Element;
}
export const settingsGroups = slot<SettingsGroup>("tau.settings-groups");

const GREY: [string, string] = ["#a9aeb5", "#7d838b"];
type Listed = SettingsPage & { id: string; from?: Extension };
const OWN: Listed[] = [
  { id: "general", title: "General", icon: "gear", tint: GREY, Draw: () => <GeneralPage /> },
  { id: "shortcuts", title: "Shortcuts", icon: MAC ? "command" : "keyboard", tint: ["#8b9097", "#4d5259"], Draw: () => <Shortcuts /> },
  { id: "extensions", title: "Extensions", icon: "layers", tint: ["#8f7bff", "#5b43e0"], Draw: () => <ExtensionsPage /> },
  { id: "server", title: "Server", icon: "server", tint: GREY, of: "server", finds: ["Server Name", "Token"], Draw: () => <ServerPage /> },
];
/** By extension, as one can fail alone. */
const theirs = () => inside(settingsPages).map((x): Listed => ({ ...x.thing, id: x.by, from: x.from })).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
const pages = (): Listed[] => [OWN[0], ...theirs().filter((p) => !p.of), ...OWN.slice(1, 3), OWN[3], ...theirs().filter((p) => p.of)];
const pageOf = ({ page }: Place) => pages().find((p) => p.id === page) ?? OWN[0];
const inApp = () => pages().filter((p) => !p.of && !p.under);
const onServer = () => pages().filter((p) => p.of && !p.under && p.id !== "server");
const under = (p: Place) => pageOf(p).under ?? pageOf(p).id;
const nameOf = (p: Place) => (p.item !== undefined && titles()[p.item]) || (p.page === "server" ? (server()?.name() ?? "Add Server") : pageOf(p).title);

export const STATUS: Record<Status, string> = { online: "Connected", connecting: "Connecting…", offline: "Can't reach it. Retrying…", refused: "The token is no longer valid" };

const BAR = 52;

export function SettingsWindow() {
  return (
    <If when={settingsOpen()}>
      <Window
        id="settings"
        title="Settings"
        defaultSize={{ width: 740, height: 560 }}
        minSize={{ width: 700, height: 400 }}
        defaultPosition="center"
        titleBar={{ style: "hidden", height: BAR, ...windowButtons({ x: 19, y: 19 }) }}
        onOpenChange={(e) => !e.open && settingsOpen.set(false)}
      >
        <Settings />
      </Window>
    </If>
  );
}

export function Settings() {
  const win = currentWindow();
  effect(() => void (S.inFront(win) && noticeIn.set("settings")));
  const query = signal("");
  const shut = () => settingsOpen.set(false);
  keymap.bind({ "mod+w": shut, "mod+,": shut, "mod+[": () => step(-1), "mod+]": () => step(1) });
  const open = (id: string) => {
    query.set("");
    go(id);
  };
  const found = computed(() => {
    const words = query().trim().toLowerCase();
    if (!words) return [];
    const groups = [...inside(settingsGroups).map((g) => ({ page: g.thing.page, finds: g.thing.finds }))];
    return pages().filter((p) => !p.under && (!p.of || server())).flatMap((p) => [p.title, ...(p.finds ?? []), ...groups.flatMap((g) => (g.page === p.id ? g.finds : []))].filter((f) => f.toLowerCase().includes(words)).slice(0, 6).map((found) => ({ ...p, found })));
  });
  const rows = (of: () => Listed[]) => <Each of={of()} key={(e) => e.id}>{(e) => <PageRow on={under(place()) === e().id} label={e().title} icon={e().icon} tint={e().tint} onPress={() => open(e().id)} />}</Each>;
  return (
    <View class="flex-1 flex-row" style={{ backgroundColor: SET.content, ...LETTERS }}>
      <View style={{ width: SIDE, backgroundColor: SET.side, borderRightWidth: RULE.width, borderColor: RULE.color }}>
        <View desktop={{ windowDrag: true }} style={{ height: MAC ? BAR : SPACE.near }} />
        <View style={{ paddingHorizontal: SPACE.row, paddingTop: SPACE.row, paddingBottom: SPACE.text }}>
          <Search value={query()} placeholder="Search settings" onChange={(v) => query.set(v)} onSubmit={() => found()[0] && open(found()[0].id)} />
        </View>
        <Scroll style={{ flex: 1 }} fadingEdgeLength={{ start: 10, end: 10 }}>
          <View style={{ paddingHorizontal: SPACE.row, paddingBottom: SPACE.row }}>
            <If
              when={query().trim()}
              else={
                <View style={{ gap: SPACE.text }}>
                  <ServerRow on={under(place()) === "server"} />
                  <View style={{ gap: 2 }}>{rows(inApp)}</View>
                  <If when={server() && onServer().length}>
                    <View style={{ gap: 2 }}>{rows(onServer)}</View>
                  </If>
                </View>
              }
            >
              <View style={{ gap: 2 }}>
                <Each of={found()} key={(f) => `${f.id}/${f.found}`}>
                  {(f) => <PageRow on={false} label={f().found} detail={f().found === f().title ? undefined : f().title} icon={f().icon} tint={f().tint} onPress={() => open(f().id)} />}
                </Each>
                <If when={!found().length}>
                  <Text style={{ paddingTop: 20, textAlign: "center", fontSize: 12.5, color: INK.quiet }}>No results</Text>
                </If>
              </View>
            </If>
          </View>
        </Scroll>
      </View>
      <View class="flex-1">
        <View desktop={{ windowDrag: true }} style={{ height: BAR, paddingLeft: SPACE.part, paddingRight: SPACE.page + win.titleBar().right, gap: SPACE.row }} class="flex-row items-center">
          <View style={{ opacity: S.inFront(win) ? 1 : BEHIND }}>
            <Steps />
          </View>
          <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: 15, fontWeight: "600", color: INK.text, opacity: S.inFront(win) ? 1 : BEHIND }}>{nameOf(place())}</Text>
          <View class="flex-1" />
          <If when={place().page === "shortcuts"}>
            <View style={{ marginRight: SPACE.part - SPACE.page, height: 36, borderRadius: 18, ...RAISED.low }}>
              <ShortcutsMenu />
            </View>
          </If>
        </View>
        {/* Keyed, so that each page starts at its top. */}
        <Each of={[{ page: pageOf(place()), item: place().item }]} key={(k) => `${k.page.id}/${k.page.from?.hash ?? ""}/${k.item ?? ""}/${k.page.of ? server()?.id : ""}`}>
          {(at) => {
            const { page, item } = untracked(at);
            return (
              <Scroll style={{ flex: 1 }} fadingEdgeLength={{ start: 14 }}>
                <Sheet>
                  <ErrorBoundary fallback={(e: unknown) => (page.from && fail(page.from, e), <Text style={{ fontSize: 13, color: INK.quiet }}>This page can't be shown.</Text>)}>{page.Draw(item === undefined ? {} : { item })}</ErrorBoundary>
                </Sheet>
              </Scroll>
            );
          }}
        </Each>
      </View>
      <Notice settings />
    </View>
  );
}

function Steps() {
  const one = (icon: IconName, by: 1 | -1, label: string) => (
    <View onPress={() => step(by)} role="button" accessibilityLabel={label} disabled={!canStep(by)} style={{ height: 36, width: 37, borderRadius: 18 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} disabledStyle={OFF} class="items-center justify-center">
      <Icon name={icon} size={20} color={INK.text} />
    </View>
  );
  return (
    <View style={{ height: 36, borderRadius: 18, ...RAISED.low }} class="flex-row items-center">
      {one("chevronLeft", -1, "Back")}
      <View style={{ width: RULE.width, height: 20, backgroundColor: RULE.color }} />
      {one("chevron", 1, "Forward")}
    </View>
  );
}
const ROW = { paddingHorizontal: SPACE.row, gap: SPACE.part, borderRadius: RADIUS.row, borderCurve: "continuous" as const };
const ground = (on: boolean) => ({ backgroundColor: on ? QUIET.held.backgroundColor : QUIET.rest });

// No pressed look: NSH 0.11 keeps it on a row whose background changes while it is pressed.
function ServerRow(props: { on: boolean }) {
  const status = () => server()?.status();
  const name = () => server()?.name() ?? "Add Server";
  return (
    <View
      onPress={() => go("server")}
      role="tab"
      accessibilityState={{ selected: props.on }}
      accessibilityLabel={name()}
      style={{ ...ROW, ...ground(props.on), height: 42 }}
      hoverStyle={props.on ? {} : QUIET.hover}
      class="flex-row items-center"
    >
      <Badge round icon="server" size={28} tint={status() === "online" ? lively() : GREY} />
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 16, fontWeight: props.on ? "600" : "400", color: INK.text }}>{name()}</Text>
        <Text style={{ numberOfLines: 1, fontSize: 11, lineHeight: 14, color: status() === "refused" ? INK.bad : INK.quiet }}>{status() ? STATUS[status()!] : "Not connected"}</Text>
      </View>
    </View>
  );
}

function PageRow(props: { on: boolean; label: string; detail?: string; icon: IconName; tint: [string, string]; onPress: () => void }) {
  return (
    <View onPress={props.onPress} role="tab" accessibilityState={{ selected: props.on }} accessibilityLabel={props.label} style={{ ...ROW, ...ground(props.on), height: 30 }} hoverStyle={props.on ? {} : QUIET.hover} class="flex-row items-center">
      <Badge icon={props.icon} tint={props.tint} />
      <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: 13, fontWeight: props.on ? "600" : "400", color: INK.text }}>{props.label}</Text>
      <If when={props.detail}>
        <Text style={{ numberOfLines: 1, fontSize: 11, color: INK.quiet }}>{props.detail}</Text>
      </If>
    </View>
  );
}
