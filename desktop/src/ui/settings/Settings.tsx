import { computed, effect, type JSX, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { currentWindow, Window } from "nsh/desktop";
import { COMMANDS } from "../../commands";
import { BEHIND, INK, OFF, QUIET, RADIUS, RAISED, RULE, SPACE } from "../../look";
import { type Link, labelOf, links, statusWords } from "../../server/link";
import { canStep, go, type Page, type Place, pickServer, place, server, settingsOpen, step, titles } from "../../settings";
import * as S from "../../state";
import { MAC } from "../../system";
import { THEMES } from "../../themes";
import { Icon, type IconName } from "../Icon";
import { front } from "../../notice";
import { Notice } from "../Notice";
import { Away } from "../chat/parts";
import { Accounts } from "./Accounts";
import { General } from "./General";
import { DreamModel, Memory } from "./Memory";
import { Badge, lively, Choose, Empty, Search, SET, Sheet, SIDE } from "./parts";
import { AddServer, DefaultModel, Server, STATUS } from "./Server";
import { Shortcuts, ShortcutsMenu } from "./Shortcuts";
import { Themes } from "./Themes";
import { Timers } from "./Timers";
import { Usage } from "./Usage";

interface Entry {
  page: Page;
  label: string;
  icon: IconName;
  tint: [string, string];
  finds: string[];
}
const GREY: [string, string] = ["#a9aeb5", "#7d838b"];
const APP: Entry[] = [
  { page: "general", label: "General", icon: "gear", tint: GREY, finds: ["Color Scheme", "Dark Mode", "Tab Layout", "Text Size", "Next Tab", "Notifications"] },
  { page: "themes", label: "Themes", icon: "palette", tint: ["#ff9f5a", "#e0457b"], finds: ["Accent Color", ...THEMES.map((t) => t.name)] },
  { page: "shortcuts", label: "Shortcuts", icon: MAC ? "command" : "keyboard", tint: ["#8b9097", "#4d5259"], finds: COMMANDS.map((c) => c.label.replace("…", "")) },
];
const OF_SERVER: Entry[] = [
  { page: "accounts", label: "Accounts", icon: "users", tint: ["#59d08c", "#1f9f56"], finds: ["Add Account", "Plan Limits", "API Keys"] },
  { page: "usage", label: "Usage", icon: "chart", tint: ["#ffb45e", "#f07f1c"], finds: ["Cost", "Tokens", "Models", "Top Chats"] },
  { page: "memory", label: "Memory", icon: "brain", tint: ["#ff8fc0", "#e6488e"], finds: ["Memory Files", "Dreaming"] },
  { page: "timers", label: "Timers", icon: "timer", tint: ["#b07cff", "#6a3df0"], finds: ["Reminders", "Schedules"] },
];
const SERVER: Entry = { page: "server", label: "Server", icon: "server", tint: GREY, finds: ["Server Name", "Default Model", "Thinking", "Auto-Compact", "Prompt Cache", "Subagent Depth", "Time Zone", "Remove Server"] };
const ADD: Entry = { page: "add", label: "Add Server", icon: "plus", tint: GREY, finds: ["Setup Link"] };
const isOfServer = (page: Page) => page === "dream" || OF_SERVER.some((e) => e.page === page);

const under = (page: Page): Page => (page === "dream" ? "memory" : page === "model" ? "server" : page);
const nameOf = (p: Place) => {
  if (p.page === "server") return labelOf(p.item ?? "");
  if (p.page === "model") return "Default Model";
  if (p.page === "dream") return "Dreaming Model";
  return (p.item !== undefined && titles()[p.item]) || [...APP, ...OF_SERVER, ADD].find((e) => e.page === p.page)!.label;
};

/** Other words that find a setting. */
const ALSO: Record<string, string> = {
  "Text Size": "font zoom",
  "API Keys": "password token",
  "Add Account": "sign in log in provider claude chatgpt openai anthropic copilot subscription",
  "Setup Link": "token address",
  "Color Scheme": "appearance",
  "Next Tab": "control tab recent last used order",
};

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
        titleBar={{ style: "hidden", height: BAR, controlsOffset: { x: 19, y: 19 } }}
        onOpenChange={(e) => !e.open && settingsOpen.set(false)}
      >
        <Settings />
      </Window>
    </If>
  );
}

export function Settings() {
  const win = currentWindow();
  effect(() => void (S.inFront(win) && front.set("settings")));
  const query = signal("");
  const shut = () => settingsOpen.set(false);
  keymap.bind({ "mod+w": shut, "mod+,": shut, "mod+[": () => step(-1), "mod+]": () => step(1) });
  const open = (e: Entry) => {
    query.set("");
    go(e.page, e.page === "server" ? server()?.name : undefined);
  };
  const found = computed(() => {
    const words = query().trim().toLowerCase();
    if (!words) return [];
    return [...APP.filter((e) => e.page !== "shortcuts"), ...(server() ? [SERVER, ...OF_SERVER] : []), ADD, ...APP.filter((e) => e.page === "shortcuts")].flatMap((e) => [e.label, ...e.finds].filter((f) => `${f} ${ALSO[f] ?? ""}`.toLowerCase().includes(words)).slice(0, 6).map((label) => ({ ...e, found: label })));
  });
  const rows = (of: Entry[]) => <Each of={of}>{(e) => <PageRow on={under(place().page) === e().page} label={e().label} icon={e().icon} tint={e().tint} onPress={() => open(e())} />}</Each>;
  return (
    <View class="flex-1 flex-row" style={{ backgroundColor: SET.content }}>
      <View style={{ width: SIDE, backgroundColor: SET.side, borderRightWidth: RULE.width, borderColor: RULE.color }}>
        <View desktop={{ windowDrag: true }} style={{ height: MAC ? BAR : SPACE.near }} />
        <View style={{ paddingHorizontal: SPACE.row, paddingTop: SPACE.row, paddingBottom: SPACE.text }}>
          <Search value={query()} placeholder="Search settings" onChange={(v) => query.set(v)} onSubmit={() => found()[0] && open(found()[0])} />
        </View>
        <Scroll style={{ flex: 1 }} fadingEdgeLength={{ start: 10, end: 10 }}>
          <View style={{ paddingHorizontal: SPACE.row, paddingBottom: SPACE.row }}>
            <If
              when={query().trim()}
              else={
                <View style={{ gap: SPACE.text }}>
                  <If when={links().length}>
                    <View style={{ gap: 2 }}>
                      <Each of={links()} key={(l) => l.name}>{(l) => <ServerRow link={l()} on={under(place().page) === "server" && place().item === l().name} />}</Each>
                    </View>
                  </If>
                  <View style={{ gap: 2 }}>{rows(APP)}</View>
                  <If when={links().length}>
                    <View style={{ gap: 2 }}>{rows(OF_SERVER)}</View>
                  </If>
                  <View>{rows([ADD])}</View>
                </View>
              }
            >
              <View style={{ gap: 2 }}>
                <Each of={found()} key={(f) => `${f.page}/${f.found}`}>
                  {(f) => <PageRow on={false} label={f().found} detail={f().found === f().label ? undefined : f().label} icon={f().icon} tint={f().tint} onPress={() => open(f())} />}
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
        <View desktop={{ windowDrag: true }} style={{ height: BAR, paddingLeft: SPACE.part, paddingRight: SPACE.page, gap: SPACE.row }} class="flex-row items-center">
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
          <If when={isOfServer(place().page) && place().item === undefined && links().length > 1}>
            <Choose label="Server" of={links().map((l) => ({ value: l.name, label: labelOf(l.name) }))} value={server()?.name} onPick={pickServer} />
          </If>
        </View>
        {/* Keyed, so that each page starts at its top. */}
        <Each of={[`${place().page}/${place().item ?? ""}/${isOfServer(place().page) ? server()?.name : ""}/${linkOf(place())?.serial ?? ""}`]} key={(k) => k}>
          {() => (
            <Scroll style={{ flex: 1 }} fadingEdgeLength={{ start: 14 }}>
              <Sheet>{untracked(() => pageOf(place()))}</Sheet>
            </Scroll>
          )}
        </Each>
      </View>
      <Notice settings />
    </View>
  );
}

const linkOf = ({ page, item }: Place) => (page === "server" || page === "model" ? links().find((l) => l.name === item) : isOfServer(page) ? server() : undefined);

function pageOf({ page, item }: Place): JSX.Element {
  if (page === "general") return <General />;
  if (page === "themes") return <Themes />;
  if (page === "shortcuts") return <Shortcuts />;
  if (page === "add") return <AddServer />;
  const link = linkOf({ page, item });
  if (!link) return <Empty>No server</Empty>;
  // These work without a connection.
  if (page === "server") return <Server link={link} />;
  const away = () => (["offline", "refused"].includes(link.status()) ? statusWords(link.name) : undefined);
  return <If when={away()} else={ofServer(page, link, item)}>{(why) => <Empty><Away words={why()} name={link.name} size={13} /></Empty>}</If>;
}

function ofServer(page: Page, link: Link, item?: string): JSX.Element {
  switch (page) {
    case "model":
      return <DefaultModel link={link} />;
    case "accounts":
      return <Accounts link={link} />;
    case "usage":
      return <Usage link={link} />;
    case "memory":
      return <Memory link={link} file={item} />;
    case "dream":
      return <DreamModel link={link} />;
    default:
      return <Timers link={link} timer={item} />;
  }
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
function ServerRow(props: { link: Link; on: boolean }) {
  const status = () => props.link.status();
  return (
    <View
      onPress={() => (pickServer(props.link.name), go("server", props.link.name))}
      role="tab"
      accessibilityState={{ selected: props.on }}
      accessibilityLabel={labelOf(props.link.name)}
      style={{ ...ROW, ...ground(props.on), height: 42 }}
      hoverStyle={props.on ? {} : QUIET.hover}
      class="flex-row items-center"
    >
      <Badge round icon="server" size={28} tint={status() === "online" ? lively() : GREY} />
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 16, fontWeight: props.on ? "600" : "400", color: INK.text }}>{labelOf(props.link.name)}</Text>
        <Text style={{ numberOfLines: 1, fontSize: 11, lineHeight: 14, color: status() === "refused" ? INK.bad : INK.quiet }}>{STATUS[status()]}</Text>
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
