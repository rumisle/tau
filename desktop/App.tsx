import "./src/updates-on";
import { type Bounds, effect, setColorScheme, signal, untracked, type KeyEvent, keymap, mount, View } from "nsh";
import { Application, currentWindow, displays, Window, windows } from "nsh/desktop";
import { focusedWindows, loadServers, touch } from "./src/server/link";
import { again, loadSetup } from "./src/setup";
import * as S from "./src/state";
import { clearDrafts, loadDrafts } from "./src/ui/chat/Field";
import { TitleBar } from "./src/ui/TitleBar";
import { COMMANDS, keysFor, photo, popup, runIn, windowOrigin } from "./src/commands";
import * as Recent from "./src/recent";
import * as Said from "./src/notice";
import * as Lab from "./src/lab";
import { listenForLinks } from "./src/links";
import { keepMenu } from "./src/menu";
import { LAB } from "./src/mode";
import { MAC, MOD_KEY, WINDOWS } from "./src/system";
import { BAR, CONTROLS, GLASS, KEYCAP_FADE, RIM, SIDE, STRIP } from "./src/look";
import { SideBar, Sidebar } from "./src/ui/Sidebar";
import { SettingsWindow } from "./src/ui/settings/Settings";
import { Notice } from "./src/ui/Notice";
import { carrying, dragged, dropped } from "./src/ui/drag";
import { Popups } from "./src/ui/Popups";
import { Viewer } from "./src/ui/chat/Viewer";
import { Workspace } from "./src/ui/Workspace";
import { dark } from "./src/theme";
import { TearCard } from "./src/ui/Away";

function runOver(c: (typeof COMMANDS)[number], w: string) {
  const over = popup();
  if (over && c.scrolls) return;
  runIn(c, w);
  if (over && popup() === over) popup.set(null);
}

function bindKeys(w: string) {
  for (let n = 1; n <= 9; n++) keymap.bind(`mod+${n}`, () => (photo.set(null), S.selectTab(w, n < 9 ? n - 1 : Number.POSITIVE_INFINITY)));
  effect(() => {
    const keys = (some: typeof COMMANDS) => some.flatMap((c) => keysFor(c).map((k): [string, () => void] => [k, () => runOver(c, w)]));
    const all = keys(COMMANDS.filter((c) => !c.scrolls));
    // The composer nearly always has the keyboard, and NSH gives it every key that could edit text. Only selecting to
    // the end of a line or of the text is left to it.
    const fields = ([k]: [string, unknown]) => /^(mod\+shift|shift\+mod)\+(left|right|up|down)$/.test(k);
    const drop = [keymap.bind(Object.fromEntries(all.filter(fields))), keymap.bind(Object.fromEntries(all.filter((k) => !fields(k))), { when: "always", overFocused: true }), keymap.bind(Object.fromEntries(keys(COMMANDS.filter((c) => c.scrolls))), { when: "always", overFocused: true, repeat: true })];
    return () => drop.forEach((f) => f());
  });
  if (LAB) keymap.bind({
    "ctrl+alt+cmd+0": () => {
      Lab.restart();
      clearDrafts();
      popup.set(null);
    },
    "ctrl+alt+cmd+s": () => {
      again();
      S.newSession(w, "tau", "");
    },
    "ctrl+alt+cmd+d": () => setColorScheme(dark() ? "light" : "dark"),
  });
}

function Shell() {
  const win = currentWindow();
  const w = win.id;
  bindKeys(w);
  effect(() => {
    const on = win.state()?.focused;
    const others = untracked(focusedWindows).filter((x) => x !== w);
    focusedWindows.set(on ? [...others, w] : others);
    return () => focusedWindows.set(untracked(focusedWindows).filter((x) => x !== w));
  });
  effect(() => {
    const b = win.state()?.bounds;
    if (b) {
      windowOrigin[w] = b.origin;
    }
  });
  // Set here because a reactive `titleBar` prop throws on macOS in NSH 0.11.1. The window grows when its panes need
  // more room, and shrinks back once they don't, unless the user has resized it since.
  let shown = untracked(() => S.tab(w).id);
  let grown: { from: Bounds; to: { width: number; height: number } } | undefined;
  effect(() => {
    const need = S.leastSize(w);
    const same = shown === S.tab(w).id;
    shown = S.tab(w).id;
    const now = untracked(() => win.state()?.bounds);
    const screen = untracked(() => screenOf(now));
    const least = screen ? { width: Math.min(need.width, screen.size.width), height: Math.min(need.height, screen.size.height) } : need;
    if (now && !same && !grown) return win.set({ minSize: { width: Math.min(least.width, now.size.width), height: Math.min(least.height, now.size.height) } });
    win.set({ minSize: least });
    if (!now) return;
    const alike = (a: { width: number; height: number }, b: { width: number; height: number }) => Math.abs(a.width - b.width) < 2 && Math.abs(a.height - b.height) < 2;
    if (grown && !alike(now.size, grown.to)) grown = undefined;
    const base = grown?.from ?? now;
    const size = { width: Math.max(base.size.width, least.width), height: Math.max(base.size.height, least.height) };
    if (alike(size, now.size)) return;
    grown = alike(size, base.size) ? undefined : { from: base, to: size };
    const within = (at: number, length: number, from: number, room: number) => Math.max(from, Math.min(at, from + room - length));
    const origin = screen ? { x: within(base.origin.x, size.width, screen.origin.x, screen.size.width), y: within(base.origin.y, size.height, screen.origin.y, screen.size.height) } : base.origin;
    win.setBounds({ origin, size });
  });
  effect(() => win.set({ titleBar: { style: "hidden", height: S.chrome(w) === "tabs" ? BAR : STRIP || BAR, controlsOffset: S.chrome(w) === "tabs" ? CONTROLS : SIDE.controls } }));
  let holding: ReturnType<typeof setTimeout> | undefined;
  const command = (e: KeyEvent, down: boolean) => {
    Recent.modifier(e.key, down);
    clearTimeout(holding);
    if (down && e.key === MOD_KEY && !e.repeat) {
      holding = setTimeout(() => S.commandHeld.set({ w, on: true }), COMMAND_HOLD);
    } else if (S.commandHeld()?.w === w && S.commandHeld()?.on && (!down || e.key !== MOD_KEY)) {
      const fading = { w, on: false };
      S.commandHeld.set(fading);
      setTimeout(() => S.commandHeld() === fading && S.commandHeld.set(null), KEYCAP_FADE.out);
    }
  };
  const front = () => S.inFront(win);
  effect(() => void (front() && Said.front.set(w)));
  effect(() => Recent.usedTab(w, S.tab(w).id));
  effect(() => void (win.state()?.focused || Recent.leave()));
  return (
    <View
      class="flex-1"
      onKeyDown={(e) => (touch(), command(e, true))}
      onMouseMove={(e) => {
        touch();
        if (carrying() && e.pressedButton === null) carrying.set(false);
      }}
      onTouchStartCapture={touch}
      // The window catches a chat dropped where nothing takes it. If it is let go outside the window, the next pointer
      // move with no button down ends the drag.
      canDrop={(v) => !!dragged(v).chat && (carrying.set(true), true)}
      onDrop={(e) => dropped(e.value)}
      onKeyUp={(e) => command(e, false)}
      style={{ backgroundColor: front() ? GLASS.wash : GLASS.behind, ...RIM }}
      macos={{ backdrop: { material: GLASS.material, blending: "behindWindow", state: front() ? "active" : "inactive" } }}
      onLayout={({ bounds }) => S.windowSizes.set({ ...S.windowSizes(), [w]: { w: bounds.size.width, h: bounds.size.height } })}
    >
      <If when={S.chrome(w) === "tabs"}>
        <View style={{ position: "absolute", left: 0, top: 0, right: 0 }}>
          <TitleBar />
        </View>
      </If>
      <If when={S.style() === "sidebar" && !S.win(w).alone}>
        <Sidebar />
      </If>
      <Workspace />
      <If when={S.style() === "sidebar" && !S.win(w).alone}>
        <SideBar />
      </If>
      <If when={S.win(w).alone || (STRIP && S.chrome(w) !== "tabs")}>
        <View desktop={{ windowDrag: true }} style={{ position: "absolute", left: 0, top: 0, right: 0, height: S.area(w).y }} />
      </If>
      <TearCard />
      <Notice />
      <Viewer w={w} />
      <Popups width={() => S.windowSizes()[w]?.w ?? 0} />
    </View>
  );
}

function screenOf(at: Bounds | undefined): Bounds | undefined {
  const middle = at && { x: at.origin.x + at.size.width / 2, y: at.origin.y + at.size.height / 2 };
  const all = displays();
  const holds = ({ origin: o, size: s }: Bounds) => !!middle && middle.x >= o.x && middle.x < o.x + s.width && middle.y >= o.y && middle.y < o.y + s.height;
  return (all.find((d) => holds(d.bounds)) ?? all[0])?.visibleBounds;
}

const COMMAND_HOLD = 700;

S.load().then(loadDrafts).then(loadSetup).then(loadServers).then(listenForLinks);
if (MAC) keepMenu();
S.onWindowFront((w) => (w === "main" && !mainOpen() ? mainOpen.set(true) : Window.get(w)?.focus()));

/** Closing the main window leaves the app in the Dock, as Mac apps do. */
const mainOpen = signal(true);
Application.on("reopen", () => {
  if (windows().length === 0) mainOpen.set(true);
});

function AppWindow(props: { id: string }) {
  return (
    <Window
      id={props.id}
      title={LAB ? "tau - lab" : "tau"}
      defaultSize={{ width: 1600, height: 900 }}
      defaultPosition={S.win(props.id).at ?? "center"}
      restoreBounds
      titleBar={{ style: "hidden", height: BAR, controlsOffset: CONTROLS }}
      transparent={MAC}
      backdrop={WINDOWS ? "sidebar" : undefined}
      onOpenChange={(e) => !e.open && (props.id === "main" ? mainOpen.set(false) : S.closeWindow(props.id))}
    >
      <Shell />
    </Window>
  );
}

// NSH 0.11.1 on macOS opens no window when the root's only child is a list of them, so the main one stands beside the
// list.
mount(() => (
  <>
    <If when={mainOpen()}>
      <AppWindow id="main" />
    </If>
    <SettingsWindow />
    <Each of={S.workspace().windows.filter((x) => x.id !== "main")} key={(x) => x.id}>
      {(x) => <AppWindow id={x().id} />}
    </Each>
  </>
));
