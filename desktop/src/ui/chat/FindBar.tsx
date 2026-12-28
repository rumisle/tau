import { createMotion, effect, keymap, signal, Text, untracked, View, type InputRef } from "nsh";
import { popup } from "../../commands";
import * as F from "../../find";
import { CONTROL, HEADER, ICON, INK, MENU, OFF, over, QUIET, SPACE } from "../../look";
import { SPRING_PHYSICS } from "../../motion";
import { chatOf } from "../../server/link";
import { type Hit, inARow, rangesIn } from "../../server/search";
import { stampOf } from "../../reading";
import * as X from "../../transcript";
import { draftOf } from "./Field";
import { Icon, type IconName } from "../Icon";
import { Hint } from "../TitleBar";
import { Input } from "../Input";

const PAUSE = 120;

export function FindBar(props: { pane: string; view: string; focused: boolean }) {
  const f = () => F.findOf(props.pane)!;
  const input = signal<InputRef | null>(null);
  effect(() => {
    F.asked();
    const field = input();
    // After the composer, which also takes the focus when a menu closes.
    if (untracked(() => props.focused) && !popup()) setTimeout(() => {
      field?.focus();
      field?.setSelection(0, untracked(() => F.findOf(props.pane)?.query ?? "").length);
    }, 0);
  });
  effect(() => {
    if (!props.focused) return;
    return keymap.bind({ escape: () => F.closeFind(props.pane), "mod+g": () => F.step(props.pane, 1), "mod+shift+g": () => F.step(props.pane, -1) }, { when: "always" });
  });
  effect(() => {
    const query = F.findOf(props.pane)?.query ?? "";
    const chat = chatOf(props.view);
    if (!query.trim() || !chat || untracked(() => F.findOf(props.pane)?.hits)) return;
    const timer = setTimeout(async () => {
      const from = untracked(() => F.findOf(props.pane)?.from);
      const ask = (q: string) => chat.link.searchIn(chat.id, q).catch(() => ({ hits: [], terms: [] }));
      // First as a phrase, then as separate words.
      let found = await ask(inARow(query));
      if (from !== undefined && !found.hits.some((h) => h.entryId === from)) found = await ask(query);
      F.answer(props.pane, query, F.withThoughts(X.transcriptOf(props.view).items, found.hits, found.terms), found.terms);
    }, PAUSE);
    return () => clearTimeout(timer);
  });
  // The chat has grown: search again, but stay at the same match.
  let read: string | undefined;
  effect(() => {
    const now = stampOf(X.transcriptOf(props.view).items);
    const was = read;
    read = now;
    if (was === undefined || was === now || X.runningTurn(props.view)?.steps.some((s) => s.kind === "text" && s.streaming)) return;
    const timer = setTimeout(() => untracked(async () => {
      const [f, chat] = [F.findOf(props.pane), chatOf(props.view)];
      if (!f?.hits || !f.query.trim() || !chat) return;
      const found = await chat.link.searchIn(chat.id, f.terms.length > 1 ? f.query : inARow(f.query)).catch(() => undefined);
      if (found) F.refresh(props.pane, f.query, F.withThoughts(X.transcriptOf(props.view).items, found.hits, found.terms), found.terms);
    }), 4 * PAUSE);
    return () => clearTimeout(timer);
  });
  effect(() => () => void (untracked(() => props.focused) && !untracked(popup) && setTimeout(() => draftOf(untracked(() => props.view)).focus(), 0)));
  const count = () => {
    const { hits, query } = f() ?? {};
    const n = F.countOf(props.pane);
    return !hits || !query?.trim() ? "" : n ? `${n.at} of ${n.of}` : "None";
  };
  effect(() => {
    // Cached, as a long chat has a lot of text.
    const items = X.transcriptOf(props.view).items;
    const terms = F.marksOf(props.pane);
    const known = new Map<Hit, number>();
    F.countWith(props.pane, (hit) => {
      if (!known.has(hit)) known.set(hit, rangesIn(F.textAt(items, hit, terms) ?? "", terms).length);
      return known.get(hit)!;
    });
  });
  const some = () => (f()?.hits?.length ?? 0) > 0;
  const come = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], translateY: [-8, 0] } } });
  return (
    <View
      style={{
        position: "absolute",
        top: 4,
        right: HEADER.right,
        zIndex: 5,
        width: 296,
        maxWidth: "92%",
        height: CONTROL.large.height,
        paddingLeft: SPACE.text - 2,
        paddingRight: (CONTROL.large.height - CONTROL.small.height) / 2,
        gap: SPACE.part,
        borderRadius: CONTROL.large.height / 2,
        backgroundColor: over(0.96),
        boxShadow: MENU.panel.boxShadow,
        borderWidth: MENU.panel.borderWidth,
        borderColor: MENU.panel.borderColor,
        ...come.style,
      }}
      class="flex-row items-center"
    >
      <Icon name="search" size={ICON.lead} color={INK.quiet} />
      <Input
        ref={(r) => input.set(r)}
        testID={`find:${props.pane}`}
        value={f()?.query ?? ""}
        placeholder="Find in chat"
        submitBehavior="submit"
        onChange={(e) => F.setQuery(props.pane, e.value)}
        onSubmit={() => F.step(props.pane, 1)}
        class="flex-1"
      />
      <Text style={{ fontVariant: ["tabular-nums"], fontSize: 11.5, color: INK.quiet }}>{count()}</Text>
      <View class="flex-row">
        <Button icon="chevronUp" label="Older Match" keys="↩" disabled={!some()} onPress={() => F.step(props.pane, 1)} />
        <Button icon="chevronDown" label="Newer Match" keys={keymap.label("mod+shift+g")} disabled={!some()} onPress={() => F.step(props.pane, -1)} />
        <Button icon="x" label="Close" keys="esc" onPress={() => F.closeFind(props.pane)} />
      </View>
    </View>
  );
}

function Button(props: { icon: IconName; label: string; keys: string; disabled?: boolean; onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      disabled={props.disabled}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Hint label={props.label} keys={props.keys} />}
      style={{ width: CONTROL.small.height, height: CONTROL.small.height, borderRadius: CONTROL.small.height / 2 }}
      hoverStyle={QUIET.hover}
      activeStyle={QUIET.held}
      disabledStyle={OFF}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={CONTROL.small.icon} color={INK.soft} />
    </View>
  );
}
