// The windows. The core opens them and an extension fills them: the shell.

import { batch, computed, effect, ErrorBoundary, type JSX, signal, Storage, Text, untracked, View } from "nsh";
import { Application, currentWindow, Window, windows } from "nsh/desktop";
import { BAR, CONTROLS, GLASS, INK, LETTERS, RIM, SPACE } from "../ui/look";
import { WINDOWS } from "../system";
import { bindKeys } from "../commands";
import { slot } from "../contract";
import { Everything, fail, failureOf, forgive, guarded, inside, shell, titleOf } from "../extensions/extension";
import { openSettings } from "../settings/places";
import { Welcome } from "../server/connect";
import { front as noticeIn } from "../ui/notice";
import { Notice } from "./Notice";
import { Rename } from "../ui/menu";
import { carrying, popup, popupIn } from "../ui/popup";
import { touch, windowHasFocus } from "./presence";
import { change, SERVER_NAME, server, serverRead } from "../server/server";
import * as S from "./state";
import { moved, Press, windowButtons } from "../ui/controls";

/** What fills the windows and arranges what is open in them (state.ts). An extension with one says so in its
 * `extension.json`. */
export interface Shell {
  /** Fills one window. It is drawn once in each. */
  Draw: () => JSX.Element;
  /** Shows a page, when nobody says where. Otherwise it goes where it is open, or into a tab. */
  open?: (w: string, page: S.Page) => void;
}
export const shells = slot<Shell>("tau.shells");
/** Drawn over all else in each window, such as a popup. */
export const over = slot<() => JSX.Element>("tau.over");

const DEFAULT = "tabs";
const KEY = "shell";
export async function loadShell() {
  chooseShell((await Storage.getItem(KEY)) ?? DEFAULT);
}
export function chooseShell(id: string) {
  forgive(id);
  shell.set(id);
  tries.set(untracked(tries) + 1);
  void Storage.setItem(KEY, id);
}
const tries = signal(0);
const now = () => inside(shells).find((x) => x.by === shell());
const used = () => {
  const x = now();
  return x && guarded(x);
};

/** The window used last. */
const front = signal("main");
export const frontWindow = () => S.win(front()).id;
/** Shows a page: where the shell sees fit, or beside what has the keyboard. */
export function open(page: S.Page, where?: "beside") {
  const w = untracked(frontWindow);
  if (where === "beside") S.openBeside(w, page);
  else {
    const x = untracked(used);
    x?.open ? x.open(w, page) : S.bring(w, page);
  }
  if (!windows().some((x) => x.id === w)) S.toFront(w);
}
/** The page that has the keyboard: in the window used last, or in one. */
export function current(w = front()): S.Page | undefined {
  const t = S.tab(w);
  return t.pages[t.focus];
}

function Fill() {
  const win = currentWindow();
  const w = win.id;
  /** Another object for another shell, for a new version of it, and for another try. */
  const x = computed(now);
  const drawn = computed(() => (tries(), { x: x() }));
  bindKeys(w);
  effect(() => {
    const on = !!win.state()?.focused;
    if (on) batch(() => (front.set(w), noticeIn.set(w)));
    windowHasFocus(w, on);
    return () => windowHasFocus(w, false);
  });
  effect(() => {
    const at = win.state()?.bounds.origin;
    if (at) S.windowOrigin[w] = at;
  });
  // It was dropped somewhere.
  effect(() => void (S.workspace(), untracked(() => carrying() && carrying.set(false))));
  const inFront = () => S.inFront(win);
  return (
    <View
      class="flex-1"
      onKeyDown={touch}
      onMouseMove={(e) => {
        moved(e);
        touch();
        // A drag that ended outside the window tells nobody.
        if (carrying() && e.pressedButton === null) carrying.set(false);
      }}
      canDrop={(v) => !!S.dragged(v).page && !!popup() && (carrying.set(true), true)}
      onDrop={() => carrying.set(false)}
      onTouchStartCapture={touch}
      onLayout={({ bounds }) => S.windowSizes.set({ ...untracked(S.windowSizes), [w]: { w: bounds.size.width, h: bounds.size.height } })}
      style={{ backgroundColor: inFront() ? GLASS.wash : GLASS.behind, ...RIM, ...LETTERS }}
      macos={{ backdrop: { material: GLASS.material, blending: "behindWindow", state: inFront() ? "active" : "inactive" } }}
    >
      <If when={server()} else={<If when={serverRead()}><Welcome /></If>}>
        <Each of={[drawn()]} key={(d) => d}>
          {(d) => {
            const { x } = untracked(d);
            // What the last one asked of the window.
            win.set({ titleBar: TITLE_BAR, minSize: LEAST });
            return x ? <ErrorBoundary fallback={(e: unknown) => (fail(x.from, e), <Spare />)}>{untracked(() => x.thing.Draw())}</ErrorBoundary> : <Spare />;
          }}
        </Each>
      </If>
      <Notice />
      <Everything in={over} />
      <If when={popupIn(w, SERVER_NAME)}>
        <Rename current={() => server()?.name() ?? ""} onRename={(label) => label && void change({ label })} />
      </If>
    </View>
  );
}

/** When the shell does not work. It uses nothing but the core. */
function Spare() {
  const other = () => shell() !== DEFAULT;
  return (
    <View desktop={{ windowDrag: true }} class="flex-1 items-center justify-center" style={{ gap: SPACE.part }}>
      <Text style={{ fontSize: 15, fontWeight: "600", color: INK.text }}>{`${titleOf(shell())} can't be shown`}</Text>
      <Text style={{ fontSize: 13, color: INK.quiet }}>{failureOf(shell()) ?? "It isn't installed."}</Text>
      <View class="flex-row" style={{ gap: SPACE.part, paddingTop: SPACE.part }}>
        <Press label="Open Settings" onPress={() => openSettings("extensions")} />
        <Press strong label={other() ? `Use ${titleOf(DEFAULT)}` : "Try Again"} onPress={() => chooseShell(DEFAULT)} />
      </View>
    </View>
  );
}

const TITLE_BAR = { style: "hidden" as const, height: BAR, ...windowButtons(CONTROLS) };
const LEAST = { width: 560, height: 360 };

/** Closing the main window leaves the app in the Dock, as Mac apps do. */
const mainOpen = signal(true);
S.onWindowFront((w) => (w === "main" && !untracked(mainOpen) ? mainOpen.set(true) : Window.get(w)?.focus()));
Application.on("reopen", () => {
  if (windows().length === 0) mainOpen.set(true);
});

function AppWindow(props: { id: string }) {
  const id = untracked(() => props.id);
  return (
    <Window
      id={id}
      title="tau"
      defaultSize={{ width: 1600, height: 900 }}
      defaultPosition={untracked(() => S.win(id).at) ?? "center"}
      minSize={LEAST}
      restoreBounds
      titleBar={TITLE_BAR}
      backdrop={WINDOWS ? "sidebar" : undefined}
      onOpenChange={(e) => !e.open && (id === "main" ? mainOpen.set(false) : S.closeWindow(id))}
    >
      <Fill />
    </Window>
  );
}

export const Windows = () => (
  <>
    <If when={mainOpen()}>
      <AppWindow id="main" />
    </If>
    <Each of={S.workspace().windows.filter((x) => x.id !== "main")} key={(x) => x.id}>
      {(x) => <AppWindow id={x().id} />}
    </Each>
  </>
);
