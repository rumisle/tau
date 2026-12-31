// One window: the tabs, over it or at its side, and the panes.

import { cleanup, effect, type KeyEvent, untracked, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { BAR, CONTROLS, KEYCAP_FADE, SIDE, SIDEBAR, STRIP } from "tau/look";
import { GAP } from "tau/tree";
import { MOD_KEY, windowButtons } from "tau/ui";
import * as S from "tau/workspace";
import { Panes } from "extensions/panes";
import * as Recent from "./recent";
import { SideBar, Sidebar } from "./Sidebar";
import { atSide, commandHeld, sidebarShown } from "./state";
import { TearCard } from "./TearCard";
import { TitleBar } from "./TitleBar";

const COMMAND_HOLD = 700;
/** The tab bar needs this much. */
const LEAST = 460;

export function Layout() {
  const win = currentWindow();
  const w = win.id;
  const alone = () => !!S.win(w).alone;
  const chrome = () => (alone() ? "bare" : !atSide() ? "tabs" : sidebarShown() ? "sidebar" : "bare");
  // Computed rather than measured, so panes animate along with a change of layout.
  const area = () => {
    const { w: width, h } = S.windowSizes()[w] ?? { w: 0, h: 0 };
    const left = chrome() === "sidebar" ? SIDEBAR : GAP;
    const top = chrome() === "tabs" ? BAR : STRIP || GAP;
    return { x: left, y: top, w: Math.max(0, width - left - GAP), h: Math.max(0, h - top - GAP) };
  };
  effect(() => win.set({ titleBar: { style: "hidden", height: chrome() === "tabs" ? BAR : STRIP || BAR, ...windowButtons(chrome() === "tabs" ? CONTROLS : SIDE.controls) } }));

  let holding: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(holding));
  const command = (e: KeyEvent, down: boolean) => {
    Recent.modifier(e.key, down);
    clearTimeout(holding);
    if (down && e.key === MOD_KEY && !e.repeat) {
      holding = setTimeout(() => commandHeld.set({ w, on: true }), COMMAND_HOLD);
    } else if (commandHeld()?.w === w && commandHeld()?.on && (!down || e.key !== MOD_KEY)) {
      const fading = { w, on: false };
      commandHeld.set(fading);
      setTimeout(() => commandHeld() === fading && commandHeld.set(null), KEYCAP_FADE.out);
    }
  };
  effect(() => Recent.usedTab(w, S.tab(w).id));
  effect(() => void (win.state()?.focused || untracked(Recent.leave)));
  return (
    <View class="flex-1" onKeyDown={(e) => command(e, true)} onKeyUp={(e) => command(e, false)}>
      <If when={chrome() === "tabs"}>
        <View style={{ position: "absolute", left: 0, top: 0, right: 0 }}>
          <TitleBar />
        </View>
      </If>
      <If when={atSide() && !alone()}>
        <Sidebar />
      </If>
      <Panes
        area={area()}
        corner={chrome() === "bare" ? { w: alone() ? SIDE.clearAlone : SIDE.clear, h: SIDE.top } : undefined}
        least={chrome() === "tabs" ? LEAST : 0}
      />
      <If when={atSide() && !alone()}>
        <SideBar />
      </If>
      <If when={alone() || (STRIP && chrome() !== "tabs")}>
        {/* Not over the window's own buttons on Windows, which it would take the clicks of. */}
        <View desktop={{ windowDrag: true }} style={{ position: "absolute", left: 0, top: 0, right: win.titleBar().right, height: area().y }} />
      </If>
      <TearCard />
    </View>
  );
}
