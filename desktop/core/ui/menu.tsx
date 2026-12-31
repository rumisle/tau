// A popup with a field and a list of what can be chosen, as "tau/menu".

import { cleanup, computed, createMotion, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { CONTROL, ICON, INK, MENU, QUIET, RULE, SPACE } from "./look";
import { pieces } from "../server/search";
import { thin } from "./theme";
import { DragPill } from "./lines";
import { carrying, closePopup, popup } from "./popup";
import * as S from "../windows/state";
import type { Dragged } from "../windows/state";
import { ChatDot, Clear, follower, Icon, type IconName, Input, Keycap, moved, TabIcon } from "./controls";

export type Entry =
  | {
      kind: "item";
      label: string;
      icon?: IconName;
      tab?: { icon: IconName; panes: number; detail: string; detailIcon: IconName };
      chat?: { working: boolean; unread: boolean };
      said?: { text: string; ranges: [number, number][] };
      line?: string;
      pinned?: boolean;
      archived?: boolean;
      drag?: Dragged;
      onMenu?: (at: { x: number; y: number }) => void;
      shortcut?: string;
      checked?: boolean;
      more?: boolean;
      hit?: [number, number] | null;
      run: () => void;
    }
  | { kind: "section"; label: string; icon?: IconName; act?: { label: string; icon?: IconName; run: () => void } }
  | { kind: "rule" };
type Item = Extract<Entry, { kind: "item" }>;

/** Drops sections and rules that would be left without items. */
export function filter(entries: Entry[], query: string): Entry[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return entries;
  }
  const out: Entry[] = [];
  let section: Entry | null = null;
  for (const e of entries) {
    if (e.kind === "item") {
      if (e.label.toLowerCase().includes(q)) {
        if (section) {
          out.push(section);
          section = null;
        }
        out.push(e);
      }
    } else if (e.kind === "section") {
      section = e;
    } else {
      section = null;
      if (out.length && out[out.length - 1].kind !== "rule") {
        out.push(e);
      }
    }
  }
  while (out.length && out[out.length - 1].kind === "rule") {
    out.pop();
  }
  return out;
}

const ROUND = SPACE.part;
const MIDDLE = { top: 77 };
const AROUND = MENU.field + MENU.footer + 4 * SPACE.row;

/** A popup with a search field and a list. Enter with no results calls `onCreate`. */
export function Menu(props: {
  entries: (query: string) => Entry[];
  placeholder: string;
  /** The field's initial text, selected. For renaming. */
  initial?: string;
  closing?: () => boolean;
  fade?: number;
  /** Nothing is highlighted at first. */
  unlit?: boolean;
  fieldBelow?: boolean;
  hint?: string;
  /** Reserves a column for icons and checkmarks, so that labels line up. */
  marks?: boolean;
  footer?: { label: string; keys: string }[];
  /** From the window's left. In its middle without. */
  left?: number;
  top?: number;
  width: number;
  onClose: () => void;
  onCreate?: (query: string) => void;
  onQuery?: (query: string) => void;
  /** The menu stays open after `onCreate`, for the next step. */
  stays?: boolean;
}) {
  const query = signal(untracked(() => props.initial ?? ""));
  // Cached, so that entries keep their identity and the highlight can find them.
  const shown = computed(() => props.entries(query()));
  const items = computed(() => shown().filter((e): e is Item => e.kind === "item"));
  const first = Math.max(0, items().findIndex((i) => i.checked));
  const highlight = signal(props.unlit || props.initial !== undefined ? -1 : first);
  const run = (item: { run: () => void } | undefined) => {
    props.onClose();
    item?.run();
  };
  const submit = () => {
    const at = props.initial !== undefined && !query().trim() ? 0 : highlight();
    const item = items()[Math.min(at, items().length - 1)];
    if (item) {
      run(item);
    } else if (props.onCreate && query().trim()) {
      const typed = query().trim();
      if (props.stays) query.set("");
      else props.onClose();
      props.onCreate(typed);
    }
  };
  const list = follower();
  const w = currentWindow().id;
  const room = () => S.windowSizes()[w] ?? { w: 1600, h: 900 };
  const width = () => Math.min(props.width, room().w - 2 * ROUND);
  const top = () => props.top ?? MIDDLE.top;
  const left = () => props.left ?? (room().w - props.width) / 2;
  const most = () => Math.max(MENU.tabRow, Math.min(MENU.rows * MENU.row, room().h - top() - AROUND));
  const heightOf = (e: Entry) => (e.kind === "rule" ? 11 : e.kind === "item" && (e.tab || e.said || e.line !== undefined) ? MENU.tabRow : MENU.row);
  const step = (d: number) => {
    const n = items().length;
    if (!n) return;
    highlight.set((Math.max(highlight(), d > 0 ? -1 : 0) + d + n) % n);
    look();
  };
  const look = () => {
    const all = shown();
    const i = all.indexOf(items()[highlight()]);
    const total = all.reduce((h, e) => h + heightOf(e), 0);
    const above = all[i - 1];
    list.show(all.slice(0, i).reduce((h, e) => h + heightOf(e), 0), heightOf(all[i]), Math.min(total, most()), above && above.kind !== "item" ? heightOf(above) : 0);
  };
  untracked(() => highlight() > 0 && look());
  let carried = false;
  effect(() => {
    if (carried && !carrying()) props.onClose();
    carried = carrying();
  });
  cleanup(() => carrying.set(false));
  keymap.bind(
    {
      up: () => step(-1),
      down: () => step(1),
    },
    { when: "always", repeat: true },
  );

  keymap.bind("escape", props.onClose, { when: "always" });

  const fade = createMotion();
  effect(() => {
    if (props.closing?.()) {
      fade.play({ duration: props.fade ?? 0, easing: "easeOut", keyframes: { opacity: [1, 0] } });
    }
  });
  const field = () => (
    <View style={{ height: MENU.field, ...MENU.fieldLook, ...(props.fieldBelow ? { marginBottom: 0, marginTop: SPACE.part } : shown().length || props.hint ? {} : { marginBottom: 0 }) }} class="flex-row items-center">
      <Icon name={props.fieldBelow ? "filter" : props.initial !== undefined ? "pencil" : "search"} size={ICON.lead} color={INK.quiet} />
      <Input
        testID="menu-search"
        autoFocus
        selectTextOnFocus={props.initial !== undefined}
        value={query()}
        placeholder={props.placeholder}
        submitBehavior="submit"
        onChange={(e) => {
          query.set(e.value);
          highlight.set(props.initial !== undefined ? -1 : 0);
          props.onQuery?.(e.value);
        }}
        onSubmit={submit}
        class="flex-1"
      />
      <If when={query()}>
        <Clear onPress={() => (query.set(""), highlight.set(0))} />
      </If>
    </View>
  );
  return (
    <View
      style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 10, opacity: carrying() ? 0 : 1, transitionProperty: "opacity", transitionDuration: 110, pointerEvents: props.closing?.() || carrying() ? "none" : "auto" }}
      onPress={props.onClose}
      accessible={false}
    >
      <View
        onPress={() => {}}
        accessible={false}
        style={{
          position: "absolute",
          left: Math.max(ROUND, Math.min(left(), room().w - ROUND - width())),
          top: top(),
          width: width(),
          opacity: fade.opacity,
          ...MENU.panel,
        }}
        macos={{ backdrop: { material: MENU.material, blending: "withinWindow", state: "active" } }}
      >
        {props.fieldBelow ? null : field()}
        <If when={props.hint && shown().length === 0}>
          <View style={{ paddingVertical: props.fieldBelow ? 36 : 6 }} class="items-center">
            <Text class="text-[12.5px] text-quiet">{props.hint}</Text>
          </View>
        </If>
        <Scroll ref={list.ref} onScroll={list.onScroll} fadingEdgeLength={props.fieldBelow ? { start: 0, end: 14 } : undefined} style={{ maxHeight: most() }}>
        <Each of={shown()}>
          {(entry) => {
            const e = entry();
            if (e.kind === "rule") {
              return <View style={{ height: 1, marginVertical: 5, marginHorizontal: MENU.pad, backgroundColor: MENU.rule }} />;
            }
            if (e.kind === "section") {
              return (
                <View style={{ height: MENU.row, paddingHorizontal: MENU.pad }} class="flex-row items-center gap-2">
                  {e.icon ? <Icon name={e.icon} size={ICON.lead} color={INK.quiet} /> : null}
                  <Text class="flex-1" style={MENU.heading}>{e.label}</Text>
                  {e.act ? (
                    <View
                      onPress={() => run(e.act)}
                      role="button"
                      accessibilityLabel={e.act.label}
                      style={{ height: CONTROL.small.height, minWidth: CONTROL.small.height, paddingHorizontal: e.act.icon ? 0 : SPACE.part, marginRight: e.act.icon ? (ICON.lead - CONTROL.small.height) / 2 : -SPACE.part, borderRadius: CONTROL.small.height / 2 }}
                      hoverStyle={QUIET.hover}
                      activeStyle={QUIET.held}
                      class="items-center justify-center"
                    >
                      {e.act.icon ? <Icon name={e.act.icon} size={ICON.lead} color={INK.quiet} /> : <Text class="text-[12.5px] text-brand">{e.act.label}</Text>}
                    </View>
                  ) : null}
                </View>
              );
            }
            const at = () => items().indexOf(e);
            const lit = () => highlight() === at();
            return (
              <View
                role="menuitem"
                accessibilityLabel={[e.label, e.line ?? e.said?.text ?? e.tab?.detail, e.shortcut].filter(Boolean).join(", ")}
                accessibilityState={{ selected: lit(), checked: e.checked }}
                onMouseMove={(e) => moved(e) && highlight.set(at())}
                onPress={() => run(e)}
                onContextMenu={(ev) => e.onMenu?.(ev.pagePosition)}
                dragValue={e.drag}
                dragPreview={<DragPill icon="chatTab" label={e.label} />}
                style={{
                  height: heightOf(e),
                  paddingLeft: MENU.pad,
                  paddingRight: MENU.pad,
                  borderRadius: MENU.highlightRadius,
                  backgroundColor: lit() ? MENU.highlight : "transparent",
                }}
                class="flex-row items-center gap-2"
              >
                {e.tab ? (
                  <TabIcon icon={e.tab.icon} toward="up" panes={e.tab.panes} drop={0} size={20} color={lit() ? INK.on : INK.text} />
                ) : !props.marks && !e.icon && !e.checked ? null : (
                  <View style={{ width: ICON.lead }} class="items-center">
                    {e.checked ? (
                      <Icon name="check" size={ICON.check} color={lit() ? INK.on : INK.text} />
                    ) : e.icon ? (
                      <Icon name={e.icon} size={ICON.lead} color={lit() ? INK.on : INK.text} />
                    ) : null}
                  </View>
                )}
                <View style={{ minWidth: 0 }} class="flex-1">
                  <Label text={e.label} hit={e.hit ?? null} lit={lit()} />
                  {e.tab ? (
                    <View class="flex-row items-center gap-1">
                      <Icon name={e.tab.detailIcon} size={11} color={lit() ? thin("on-brand", 0.8) : INK.quiet} />
                      <Text class={lit() ? "text-[11.5px] text-on-brand/80" : "text-[11.5px] text-quiet"}>{e.tab.detail}</Text>
                    </View>
                  ) : null}
                  {e.line !== undefined ? (
                    <Text style={{ numberOfLines: 1, marginTop: 1.5 }} class={lit() ? "text-[11.5px] text-on-brand/80" : "text-[11.5px] text-quiet"}>{e.line}</Text>
                  ) : null}
                  {e.said ? (
                    <Text style={{ numberOfLines: 1, marginTop: 1.5 }} class={lit() ? "text-[11.5px] text-on-brand/80" : "text-[11.5px] text-quiet"}>
                      <Excerpt found={e.said} color={lit() ? INK.on : INK.accent} />
                    </Text>
                  ) : null}
                </View>
                {e.tab && e.checked ? <Icon name="check" size={ICON.check} color={lit() ? INK.on : INK.text} /> : null}
                {e.archived ? <Icon name="archive" size={12} color={lit() ? thin("on-brand", 0.8) : INK.faint} /> : null}
                {e.pinned ? <Icon name="pin" size={12} color={lit() ? thin("on-brand", 0.8) : INK.faint} /> : null}
                {e.chat ? <ChatDot {...e.chat} color={lit() ? INK.on : undefined} /> : null}
                {e.shortcut ? (
                  <Text class={lit() ? "text-[12px] text-on-brand/80" : "text-[12px] text-quiet"}>{e.shortcut}</Text>
                ) : null}
                {e.more ? <Icon name="chevron" size={ICON.more} color={lit() ? INK.on : INK.quiet} /> : e.shortcut && e.line === undefined && !e.said && items().some((i) => i.more && i.shortcut) ? <View style={{ width: ICON.more }} /> : null}
              </View>
            );
          }}
        </Each>
        </Scroll>
        <If when={props.fieldBelow && (shown().length || query())}>{field()}</If>
        <If when={shown().length ? props.footer : undefined}>
          {(footer) => (
            <View
              style={{ height: MENU.footer, marginTop: 5, marginHorizontal: -MENU.panel.padding, borderTopWidth: RULE.width, borderColor: MENU.rule, paddingRight: MENU.panel.padding + MENU.pad }}
              class="flex-row items-center justify-end gap-4"
            >
              <Each of={footer()}>
                {(f) => (
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[12px] text-soft">{f().label}</Text>
                    <Keycap text={f().keys} />
                  </View>
                )}
              </Each>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}

function Label(props: { text: string; hit: [number, number] | null; lit: boolean }) {
  // Functions, because the highlight changes after this is created.
  const base = () => (props.lit ? "line-clamp-1 text-[13px] text-on-brand" : "line-clamp-1 text-[13px] text-ink");
  const hit = () => (props.lit ? "font-semibold text-on-brand" : "font-semibold text-brand");
  const [a, b] = props.hit ?? [props.text.length, props.text.length];
  return (
    <Text class={base()}>
      {props.text.slice(0, a)}
      <Text class={hit()}>{props.text.slice(a, b)}</Text>
      {props.text.slice(b)}
    </Text>
  );
}

/** What a search found, with the words that match. */
export function Excerpt(props: { found: { text: string; ranges: [number, number][] }; color: string }) {
  return (
    <Each of={pieces(props.found.text, props.found.ranges)} key={(_, i) => `${i}`}>
      {(p) => <Text style={p().hit ? { color: props.color, fontWeight: "500" } : {}}>{p().text}</Text>}
    </Each>
  );
}

/** Asks for a name. `restore`: what goes back to the name it has by itself, where the user gave it another. */
export function Rename(props: { current: () => string; restore?: string; hint?: string; onRename: (name: string | null) => void }) {
  const restore = props.restore;
  const now = untracked(props.current);
  const mine = untracked(popup);
  return (
    <Menu
      entries={() => (restore ? [{ kind: "item", label: restore, run: () => props.onRename(null) }] : [])}
      placeholder="Name"
      initial={now}
      hint={props.hint}
      width={320}
      onClose={() => untracked(popup) === mine && closePopup()}
      onCreate={(name) => name !== now && props.onRename(name)}
    />
  );
}
