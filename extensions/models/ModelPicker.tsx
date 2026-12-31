import { batch, computed, effect, keymap, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Popover } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import { popup, read } from "tau";
import { tokens, z } from "tau/lines";
import { CARD, ICON, INK, MENU, QUIET } from "tau/look";
import * as M from "tau/models";
import { thin } from "tau/theme";
import { Clear, follower, Icon, Input, moved, ProviderLogo, providerName, Segments, SEGMENTS } from "tau/ui";
import * as S from "tau/workspace";
import { actions } from "extensions/chat";

/** The chat whose model is to be chosen, asked for by the command. */
export const picking = signal<string | undefined>(undefined);
const choose = (view: string, model: M.Model) => {
  M.used(model);
  read(actions)?.runOn(view, model, M.fitted(model, M.choiceOf(view).level));
};

const BESIDES = 150;
/** `over`: the composer, which the card lines up with. */
export function ModelPicker(props: { view: string; over: ViewRef | null; focus: () => void }) {
  const open = signal(false);
  // Opens below if there is more room, as on a new tab in a low window.
  const side = signal<{ at: "top" | "bottom"; room: number }>({ at: "top", room: Number.POSITIVE_INFINITY });
  const w = currentWindow().id;
  const show = async () => {
    const m = await props.over?.measure();
    if (m) {
      const above = m.pagePosition.y - BESIDES;
      const below = (S.windowSizes()[w]?.h ?? 900) - m.pagePosition.y - m.bounds.size.height - BESIDES;
      const needs = Math.min(CARD.models.list, M.offered().length * MENU.row);
      side.set(above >= needs || above >= below ? { at: "top", room: above } : { at: "bottom", room: below });
    }
    open.set(true);
  };
  effect(() => {
    if (popup()) open.set(false);
  });
  effect(() => {
    if (open()) untracked(() => popup() && popup.set(null));
  });
  let was = false;
  effect(() => {
    if (was && !open()) untracked(() => !popup() && setTimeout(() => props.focus(), 0));
    was = open();
  });
  effect(() => {
    if (picking() === props.view) untracked(() => (picking.set(undefined), void show()));
  });
  return (
    <Popover
      style={{ flexShrink: 1, minWidth: 0 }}
      open={open()}
      onOpenChange={(e) => (e.open ? void show() : open.set(false))}
      anchor={props.over}
      placement={side().at}
      align="start"
      offset={8}
      popupStyle={{ ...CARD.popup }}
      popupStartingStyle={CARD.away}
      popupEndingStyle={CARD.away}
      popupMacos={CARD.macos}
      trigger={
        <View
          role="button"
          testID="model"
          accessibilityLabel={!known(props.view) ? "Model" : `Model: ${M.choiceOf(props.view).model.name}, ${M.LEVEL_NAMES[M.choiceOf(props.view).level]}`}
          style={{ height: z(28), paddingHorizontal: z(8), borderRadius: z(14), gap: z(6), backgroundColor: open() ? QUIET.held.backgroundColor : QUIET.rest }}
          hoverStyle={open() ? {} : QUIET.hover}
          activeStyle={QUIET.held}
          class="flex-row items-center"
        >
          <ModelLabel view={props.view} />
        </View>
      }
    >
      <Card view={props.view} room={side().room} onDone={() => open.set(false)} />
    </Popover>
  );
}

/** A chat's model is known once it has loaded. */
const known = (view: string) => !!M.chosen(view);

export function ModelLabel(props: { view: string }) {
  const choice = () => M.choiceOf(props.view);
  return (
    <View style={{ gap: z(6), flexShrink: 1, minWidth: 0, opacity: known(props.view) ? 1 : 0 }} class="flex-row items-center">
      <ProviderLogo provider={choice().model.provider} size={z(13)} color={INK.strong} />
      <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: z(12.5), color: INK.strong }}>{known(props.view) ? choice().model.name : ""}</Text>
      <If when={known(props.view) && choice().model.levels.length > 1}>
        <Text style={{ numberOfLines: 1, flexShrink: 20, fontSize: z(12.5), color: INK.quiet }}>{choice().level === "off" ? "Thinking off" : M.LEVEL_NAMES[choice().level]}</Text>
      </If>
    </View>
  );
}

const startOf = () => {
  const start = M.start();
  return start ? M.refOf(start.model) : undefined;
};

type Entry = { kind: "head"; label: string } | { kind: "model"; key: string; model: M.Model };

function Card(props: { view: string; room: number; onDone: () => void }) {
  const query = signal("");
  const choice = () => M.choiceOf(props.view);
  // Fixed while the card is open, so that picking one does not reorder the list.
  const lately = untracked(() => M.recentOf(M.refOf(choice().model), startOf()));
  const entries = computed((): Entry[] => {
    const q = query();
    const row = (model: M.Model, where: string): Entry => ({ kind: "model", key: `${where}:${M.refOf(model)}`, model });
    const out: Entry[] = [];
    const all = M.offered();
    const recent = q || all.length < CARD.models.many ? [] : lately.flatMap((r) => all.find((m) => M.refOf(m) === r) ?? []);
    if (recent.length) {
      out.push({ kind: "head", label: "Recent" }, ...recent.map((m) => row(m, "recent")));
    }
    const found = M.search(all, q);
    for (const provider of [...new Set(found.map((m) => m.provider))]) {
      out.push({ kind: "head", label: providerName(provider) }, ...found.filter((m) => m.provider === provider).map((m) => row(m, "all")));
    }
    return out;
  });
  const rows = computed(() => entries().filter((e): e is Extract<Entry, { kind: "model" }> => e.kind === "model"));
  // Fixed, so that the card does not resize while typing.
  const height = untracked(() => Math.min(CARD.models.list, Math.max(80, props.room), entries().reduce((h, e) => h + MENU.row, 0)));
  const at = signal(Math.max(0, rows().findIndex((r) => M.refOf(r.model) === M.refOf(choice().model))));
  const pick = (model: M.Model | undefined) => {
    if (model) {
      choose(props.view, model);
      props.onDone();
    }
  };
  const list = follower();
  const step = (d: number) => {
    if (!rows().length) return;
    at.set((at() + d + rows().length) % rows().length);
    look();
  };
  const look = () => {
    const i = entries().indexOf(rows()[at()]);
    list.show(i * MENU.row, MENU.row, Math.max(height, 80), entries()[i - 1]?.kind === "head" ? MENU.row : 0);
  };
  untracked(() => at() > 0 && look());
  const think = (d: number) => {
    const { model, level } = choice();
    read(actions)?.runOn(props.view, model, model.levels[Math.max(0, Math.min(model.levels.length - 1, model.levels.indexOf(level) + d))]);
  };
  keymap.bind({ up: () => step(-1), down: () => step(1) }, { when: "always", repeat: true });
  // With an empty search field, left and right change the thinking level.
  effect(() => {
    if (!query()) {
      return keymap.bind({ left: () => think(-1), right: () => think(1) }, { when: "always" });
    }
  });
  return (
    <View style={{ width: CARD.models.width, padding: MENU.panel.padding }}>
      <View style={{ height: MENU.field, ...MENU.fieldLook }} class="flex-row items-center">
        <Icon name="search" size={ICON.lead} color={INK.quiet} />
        <Input
          autoFocus
          testID="models"
          value={query()}
          placeholder="Search models"
          submitBehavior="submit"
          onChange={(e) =>
            batch(() => {
              query.set(e.value);
              at.set(0);
            })
          }
          onSubmit={() => pick(rows()[at()]?.model)}
          class="flex-1"
        />
        <If when={query()}>
          <Clear onPress={() => batch(() => (query.set(""), at.set(0)))} />
        </If>
      </View>
      <Scroll ref={list.ref} onScroll={list.onScroll} style={{ height: Math.max(height, 80), marginBottom: 5 }}>
        <Each of={entries()} key={(e) => (e.kind === "head" ? `head:${e.label}` : e.key)}>
          {(entry) => {
            const e = entry();
            if (e.kind === "head") {
              return (
                <View style={{ height: MENU.row, paddingHorizontal: MENU.pad }} class="justify-center">
                  <Text style={MENU.heading}>{e.label}</Text>
                </View>
              );
            }
            const index = () => rows().findIndex((r) => r.key === e.key);
            const lit = () => at() === index();
            return (
              <View
                onMouseMove={(e) => moved(e) && at.set(index())}
                onPress={() => pick(e.model)}
                role="button"
                accessibilityLabel={e.model.name}
                style={{ height: MENU.row, paddingHorizontal: MENU.pad, gap: MENU.pad, borderRadius: MENU.highlightRadius, borderCurve: "continuous", backgroundColor: lit() ? MENU.highlight : "transparent" }}
                class="flex-row items-center"
              >
                <ProviderLogo provider={e.model.provider} size={ICON.lead} color={lit() ? INK.on : INK.text} />
                <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: lit() ? INK.on : INK.text }}>{e.model.name}</Text>
                <Text style={{ fontVariant: ["tabular-nums"], fontSize: 12, color: lit() ? thin("on-brand", 0.8) : INK.quiet }}>{tokens(e.model.window)}</Text>
                <View style={{ width: ICON.check }}>
                  <If when={M.refOf(choice().model) === M.refOf(e.model)}>
                    <Icon name="check" size={ICON.check} color={lit() ? INK.on : INK.text} />
                  </If>
                </View>
              </View>
            );
          }}
        </Each>
        <If when={rows().length === 0}>
          <View style={{ height: 80 }} class="items-center justify-center">
            <Text style={{ fontSize: 12.5, color: INK.quiet }}>No results</Text>
          </View>
        </If>
      </Scroll>
      <View style={{ height: 1, marginHorizontal: -MENU.panel.padding, backgroundColor: MENU.rule }} />
      <Thinking view={props.view} />
    </View>
  );
}

const SHORT: Partial<Record<M.Level, string>> = { minimal: "Min", medium: "Med", xhigh: "X-High" };
function Thinking(props: { view: string }) {
  const choice = () => M.choiceOf(props.view);
  const levels = () => choice().model.levels;
  return (
    <View style={{ paddingTop: MENU.panel.padding }}>
      <View style={{ height: MENU.row, paddingHorizontal: MENU.pad }} class="flex-row items-center justify-between">
        <Text style={{ fontSize: 13, color: INK.quiet }}>Thinking</Text>
        <Text style={{ fontSize: 12, color: INK.quiet }}>{levels().length > 1 ? "← →" : ""}</Text>
      </View>
      <If when={levels().length > 1} else={<Text style={{ paddingHorizontal: MENU.pad, paddingBottom: MENU.pad, fontSize: 12.5, color: INK.quiet }}>This model has one level</Text>}>
        <Segments
          testID="thinking"
          of={levels().map((l) => ({ value: l, label: SHORT[l] ?? M.LEVEL_NAMES[l], name: M.LEVEL_NAMES[l] }))}
          value={choice().level}
          width={(CARD.models.width - 2 * MENU.panel.padding - 2 * MENU.panel.borderWidth - 2 * SEGMENTS.inset) / levels().length}
          onPick={(l) => read(actions)?.runOn(props.view, choice().model, l)}
        />
      </If>
    </View>
  );
}
