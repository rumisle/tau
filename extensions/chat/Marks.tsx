import { effect, Text, View, type JSX, type ViewRef } from "nsh";
import { CHAT, TONE } from "tau/look";
import { bestOf, type Hit, pieces, type Range, rangesIn, shareAt } from "tau/search";
import { marksOf, nthOf, targetOf } from "./find";

export const marksIn = (pane: string, text: string): Range[] => (marksOf(pane).length ? rangesIn(text, marksOf(pane)) : []);
export const standsAt = (pane: string, entry: number | undefined, thinking = false) => {
  const t: Hit | undefined = targetOf(pane);
  return !!t && t.entryId === entry && (t.kind === "reasoning") === thinking;
};

/** `one`: mark only the current match. */
/** `ink`: that of words on a colour. */
export function Marked(props: { text: string; pane: string; here?: boolean; one?: boolean; ink?: string }) {
  const found = () => (props.ink ? TONE.foundOn : TONE.found);
  const all = () => pieces(props.text, marksIn(props.pane, props.text));
  const strong = (i: number) => props.here && (!props.one || all().slice(0, i).filter((p) => p.hit).length === hereIn(props.pane, props.text));
  return (
    <Each of={all()} key={(_, i) => `${i}`}>
      {(p, i) => <Text style={{ backgroundColor: p().hit ? (strong(i()) ? found().here : found().other) : undefined, color: p().hit && props.ink ? TONE.foundOn.ink : undefined }}>{p().text}</Text>}
    </Each>
  );
}

export const hereIn = (pane: string, text: string) => nthOf(pane, marksIn(pane, text).length, () => bestOf(text, marksOf(pane)));

/** What a search can scroll to. `share`: about how far down the view the match is. */
interface Place {
  node: ViewRef;
  share: (width: number) => number;
}
const spots = new Map<string, Place>();
export const spotOf = (pane: string, key: string) => spots.get(`${pane}:${key}`);

export function Spot(props: { pane: string; of: string; text: string; children: JSX.Element }) {
  const key = `${props.pane}:${props.of}`;
  let mine: Place | undefined;
  effect(() => () => mine && spots.get(key) === mine && spots.delete(key));
  return (
    <View
      style={{ maxWidth: "100%" }}
      ref={(node) => {
        mine = {
          node,
          share: (width) => shareAt(props.text, marksIn(props.pane, props.text)[hereIn(props.pane, props.text)]?.[0] ?? 0, width / (CHAT.text / 2)),
        };
        spots.set(key, mine);
      }}
    >
      {props.children}
    </View>
  );
}
