// The first launch: steps shown in place of the page of a new tab, each until it is done or skipped. Which one shows
// depends on what is missing, so it can be left and gone on with at any time.

import { type JSX, signal, Storage, Text, untracked, View } from "nsh";
import { INK, RADIUS, RAISED, SPACE } from "../ui/look";
import { MAC } from "../system";
import { hasCommand, hintFor } from "../commands";
import { slot } from "../contract";
import { all } from "../extensions/extension";
import { isList, isText, stored } from "../stored";
import { Button, Head, Page, useKeys } from "../ui/forms";

export interface SetupStep {
  /** For good: that it was passed is kept with it. */
  id: string;
  /** The lower come first. */
  order: number;
  /** Whether there is something to do or to tell. */
  wanted?: () => boolean;
  /** Once passed, it is asked again at the next start, if it is still wanted. */
  again?: true;
  Draw: (props: { focused: boolean; onNext: () => void }) => JSX.Element;
}
export const setupSteps = slot<SetupStep>("tau.setup");

const KEY = "setup.v1";
/** Undefined until it has been read. */
const seen = signal<string[] | undefined>(undefined);
const later = signal<string[]>([]);
export const loadSetup = async () => seen.set((await stored<string[]>(KEY, isList(isText))) ?? []);

/** The step to show. "wait": not known yet. */
export function stepNow(): SetupStep | "wait" | undefined {
  const been = seen();
  if (!been) return "wait";
  return [...all(setupSteps), KEYS].sort((a, b) => a.order - b.order).find((s) => !(s.again ? later() : been).includes(s.id) && (s.wanted?.() ?? true));
}
function pass(s: SetupStep) {
  if (s.again) return later.set([...untracked(later), s.id]);
  seen.set([...(untracked(seen) ?? []), s.id]);
  void Storage.setItem(KEY, JSON.stringify(untracked(seen)));
}

export const Step = (props: { step: SetupStep; focused: boolean }) => (
  <Each of={[props.step]} key={(s) => s.id}>
    {(s) => untracked(() => s().Draw({ get focused() { return props.focused; }, onNext: () => pass(untracked(s)) }))}
  </Each>
);

const SHOWN: [command: string, does: string][] = [
  ["tabs/new", "New Tab"],
  ["search/chats", "Search Chats"],
  ["palette/open", "Commands"],
  ["panes/split-right", "Split"],
  ["chat/archive", "Archive"],
];
/** A key each: "⇧⌘P" on a Mac, "Ctrl+Shift+P" elsewhere. */
const capsOf = (keys: string) => (MAC ? [...keys] : keys.split("+"));

const KEYS: SetupStep = {
  id: "keys",
  order: 100,
  Draw: (props) => {
    useKeys(() => props.focused, { enter: props.onNext });
    return (
      <Page>
        <Head icon="keyboard" tint={["#8e8e93", "#4a4a4f"]} title="Keyboard Shortcuts" />
        <View style={{ gap: SPACE.text, paddingVertical: SPACE.group }}>
          <Each of={SHOWN.filter(([c]) => hasCommand(c) && hintFor(c))}>
            {(k) => (
              <View style={{ gap: SPACE.text }} class="flex-row items-center">
                <View style={{ width: MAC ? 84 : 128, gap: SPACE.group }} class="flex-row justify-end">
                  <Each of={capsOf(hintFor(k()[0]) ?? "")}>
                    {(c) => (
                      <View style={{ minWidth: 24, height: 24, paddingHorizontal: SPACE.near, borderRadius: RADIUS.box, borderCurve: "continuous", ...RAISED.low }} class="items-center justify-center">
                        <Text style={{ fontSize: 13, fontWeight: "500", color: INK.strong }}>{c()}</Text>
                      </View>
                    )}
                  </Each>
                </View>
                <Text style={{ fontSize: 13.5, color: INK.text }}>{k()[1]}</Text>
              </View>
            )}
          </Each>
        </View>
        <Button label="Done" onPress={props.onNext} />
      </Page>
    );
  },
};
