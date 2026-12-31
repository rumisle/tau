import { batch, computed, keymap, signal, View } from "nsh";
import { AlertDialog, ShortcutInput } from "nsh/base";
import { Menu as NativeMenu } from "nsh/desktop";
import { canonical, unfit } from "../base/keys";
import { BUTTON, CONTROL, INK, QUIET, RADIUS, TONE } from "../base/look";
import { MAC } from "../base/system";
import { Empty, Focus, Group, Row, Search, SET, sure } from "../base/ui/settings/parts";
import { choose, chosenAny, forgetChosen, known, type Known, recording } from "./commands";
import { titleOf } from "./extension";
import { Hint, Icon } from "./ui";

const nameOf = (c: Known) => c.title.replace("…", "");
/** The one that has these keys now. */
const usedBy = (keystroke: string) => known().find((c) => c.keys && !c.loses && canonical(c.keys) === canonical(keystroke));

/** Some keys belong to the system. */
function refused(keystroke: string): string | undefined {
  const why = unfit(keystroke);
  if (why) return why;
  try {
    keymap.bind(keystroke, () => {})();
  } catch {
    return "The system uses it.";
  }
}

async function set(c: Known, keystroke: string) {
  if (!keystroke) return choose(c.name, "");
  const key = canonical(keystroke);
  const label = keymap.label(key);
  const why = refused(key);
  if (why) return void AlertDialog.show({ title: `${label} can't be a shortcut`, description: why, actions: [{ label: "OK", id: "ok" }] });
  const other = usedBy(key);
  if (other && other.name !== c.name) {
    const { action } = await AlertDialog.show({
      title: `${label} is used by ${nameOf(other)}`,
      description: `${nameOf(other)} will have no shortcut.`,
      actions: [{ label: "Cancel", role: "cancel", id: "cancel" }, { label: "Replace", id: "replace" }],
    });
    if (action !== "replace") return;
  }
  // The one that had them loses them to this, and gets them back when this lets go.
  choose(c.name, c.own && canonical(c.own) === key && !other ? undefined : key);
}

const reset = (c: Known) => choose(c.name);

export function Shortcuts() {
  const query = signal("");
  const groups = computed(() => {
    const words = query().trim().toLowerCase();
    // Matches names and keys, written either way: "cmd+k" or "⌘K".
    const shown = known().filter((c) => !c.hidden && [c.title, titleOf(c.by), ...(c.keys ? [c.keys.replace("mod", MAC ? "cmd" : "ctrl"), keymap.label(c.keys)] : [])].join(" ").toLowerCase().includes(words));
    const placed = shown.filter((c) => c.order !== undefined);
    const others = shown.filter((c) => c.order === undefined);
    return [
      { title: "Window", commands: placed.filter((c) => !c.pane) },
      { title: "Panes", commands: placed.filter((c) => c.pane) },
      ...[...new Set(others.map((c) => c.by))].map((by) => ({ title: titleOf(by), commands: others.filter((c) => c.by === by) })),
    ].filter((g) => g.commands.length);
  });
  return (
    <>
      <Search line value={query()} placeholder="Filter shortcuts" onChange={(v) => query.set(v)} />
      <If when={!groups().length}>
        <Empty>No results</Empty>
      </If>
      <Each of={groups()} key={(g) => g.title}>
        {(g) => (
          <Group title={g().title}>
            <Each of={g().commands} key={(c) => c.name}>{(c) => <One command={c()} />}</Each>
          </Group>
        )}
      </Each>
    </>
  );
}

function One(props: { command: Known }) {
  const c = () => props.command;
  const on = signal(false);
  const taken = signal(0);
  const record = (is: boolean) => batch(() => (on.set(is), recording.set(is)));
  const key = () => c().keys ?? "";
  const menu = (at: { x: number; y: number }) =>
    void NativeMenu.popup(
      [
        { label: "Remove Shortcut", disabled: !key(), onSelect: () => choose(c().name, "") },
        { label: c().own ? `Reset to ${keymap.label(c().own!)}` : "Reset", disabled: !c().isChosen, onSelect: () => reset(c()) },
      ],
      at,
    );
  return (
    <Row label={nameOf(c())} detail={c().loses && `${c().loses}. Choose another to use it here.`} onMenu={menu}>
      <If when={c().isChosen}>
        <View onPress={() => reset(c())} style={{ width: CONTROL.small.height, height: CONTROL.small.height, borderRadius: CONTROL.small.height / 2 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="items-center justify-center" role="button" accessibilityLabel={`Reset ${nameOf(c())}`} tooltip={<Hint label={c().own ? `Reset to ${keymap.label(c().own!)}` : "Reset"} />}>
          <Icon name="restore" size={CONTROL.small.icon} color={INK.quiet} />
        </View>
      </If>
      <Focus on={on()}>
      <View style={{ borderRadius: RADIUS.box, borderCurve: "continuous", backgroundColor: on() ? SET.field : "transparent" }}>
      {/* A new one for each shortcut taken, as this one would go on and take the next key too. */}
      <Each of={[taken()]} key={(n) => n}>
      {() => <ShortcutInput
        value={key()}
        onChange={(e) => {
          batch(() => (record(false), taken.set(taken() + 1)));
          void set(c(), e.value);
        }}
        onFocus={() => record(true)}
        onBlur={() => record(false)}
        placeholder={on() ? "Type Shortcut" : "Record Shortcut"}
        accessibilityLabel={`${nameOf(c())} Shortcut`}
        style={{
          width: 160,
          height: CONTROL.small.height,
          borderRadius: RADIUS.box,
          borderCurve: "continuous",
          backgroundColor: key() ? BUTTON.rest : TONE.well,
        }}
        class="items-center justify-center text-center text-[12.5px] text-ink data-empty:text-quiet"
      />}
      </Each>
      </View>
      </Focus>
    </Row>
  );
}

export function ShortcutsMenu() {
  return (
    <View
      onPress={(e) => void NativeMenu.popup([{ label: "Reset All Shortcuts…", disabled: !chosenAny(), onSelect: () => void sure("Reset all shortcuts?", "Every shortcut goes back to its default.", "Reset", forgetChosen) }], e.pagePosition)}
      role="button"
      accessibilityLabel="More"
      style={{ width: 36, height: 36, borderRadius: 18 }}
      hoverStyle={QUIET.hover}
      activeStyle={QUIET.held}
      class="items-center justify-center"
    >
      <Icon name="more" size={18} color={INK.text} />
    </View>
  );
}
