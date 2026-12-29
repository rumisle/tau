import { computed, keymap, signal, Text, View } from "nsh";
import { AlertDialog, ShortcutInput } from "nsh/base";
import { Menu as NativeMenu } from "nsh/desktop";
import { type Command, COMMANDS, keysFor, usedBy } from "../../commands";
import { canonical, forgetRecorded, record, recorded, unfit } from "../../keys";
import { BUTTON, CONTROL, INK, QUIET, RADIUS, TONE } from "../../look";
import { recording } from "../../menu";
import { MAC } from "../../system";
import { Hint } from "../TitleBar";
import { Icon } from "../Icon";
import { Empty, Focus, Group, Row, Search, SET, sure } from "./parts";

const nameOf = (c: Command) => c.label.replace("…", "");
const changed = (c: Command) => recorded()[c.label] !== undefined;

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

async function set(c: Command, keystroke: string) {
  if (!keystroke) return record({ [c.label]: "" });
  const key = canonical(keystroke);
  const label = keymap.label(key);
  const why = refused(key);
  if (why) return void AlertDialog.show({ title: `${label} can't be a shortcut`, description: why, actions: [{ label: "OK", id: "ok" }] });
  const other = usedBy(key);
  if (other && other !== c) {
    const { action } = await AlertDialog.show({
      title: `${label} is used by ${nameOf(other)}`,
      description: `${nameOf(other)} will have no shortcut.`,
      actions: [{ label: "Cancel", role: "cancel", id: "cancel" }, { label: "Replace", id: "replace" }],
    });
    if (action !== "replace") return;
  }
  record({ ...(other && other !== c ? { [other.label]: "" } : {}), [c.label]: c.keys.some((k) => canonical(k) === key) ? undefined : key });
}

/** Also restores any command that uses these keys now, or that lost its own to this one. */
const reset = (c: Command) => {
  const from = COMMANDS.find((o) => o !== c && recorded()[o.label] === "" && o.keys.some((k) => canonical(k) === canonical(recorded()[c.label] || "-")));
  const taker = c.keys.map((k) => usedBy(k)).find((o) => o && o !== c);
  record({ [c.label]: undefined, ...(from ? { [from.label]: undefined } : {}), ...(taker ? { [taker.label]: taker.keys.some((k) => c.keys.includes(k)) ? "" : undefined } : {}) });
};

export function Shortcuts() {
  const query = signal("");
  const groups = computed(() => {
    const words = query().trim().toLowerCase();
    // Matches names and keys, written either way: "cmd+k" or "⌘K".
    const shown = COMMANDS.filter((c) => [c.label, ...keysFor(c).flatMap((k) => [k.replace("mod", MAC ? "cmd" : "ctrl"), keymap.label(k)])].join(" ").toLowerCase().includes(words));
    return [
      { title: "Window", commands: shown.filter((c) => !c.group) },
      { title: "Panes", commands: shown.filter((c) => c.group) },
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
            <Each of={g().commands} key={(c) => c.label}>{(c) => <One command={c()} />}</Each>
          </Group>
        )}
      </Each>
    </>
  );
}

function One(props: { command: Command }) {
  const c = () => props.command;
  const on = signal(false);
  const key = () => keysFor(c())[0] ?? "";
  const menu = (at: { x: number; y: number }) =>
    void NativeMenu.popup(
      [
        { label: "Remove Shortcut", disabled: !key(), onSelect: () => record({ [c().label]: "" }) },
        { label: c().keys[0] ? `Reset to ${keymap.label(c().keys[0])}` : "Reset", disabled: !changed(c()), onSelect: () => reset(c()) },
      ],
      at,
    );
  return (
    <Row label={nameOf(c())} onMenu={menu}>
      <If when={changed(c())}>
        <View onPress={() => reset(c())} style={{ width: CONTROL.small.height, height: CONTROL.small.height, borderRadius: CONTROL.small.height / 2 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="items-center justify-center" role="button" accessibilityLabel={`Reset ${nameOf(c())}`} tooltip={<Hint label={c().keys[0] ? `Reset to ${keymap.label(c().keys[0])}` : "Reset"} />}>
          <Icon name="restore" size={CONTROL.small.icon} color={INK.quiet} />
        </View>
      </If>
      <Focus on={on()}>
      <View style={{ borderRadius: RADIUS.box, borderCurve: "continuous", backgroundColor: on() ? SET.field : "transparent" }}>
      <ShortcutInput
        value={key()}
        onChange={(e) => void set(c(), e.value)}
        onFocus={() => (on.set(true), recording.set(true))}
        onBlur={() => (on.set(false), recording.set(false))}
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
      />
      </View>
      </Focus>
    </Row>
  );
}

export function ShortcutsMenu() {
  const any = () => Object.keys(recorded()).length > 0;
  return (
    <View
      onPress={(e) => void NativeMenu.popup([{ label: "Reset All Shortcuts…", disabled: !any(), onSelect: () => void sure("Reset all shortcuts?", "Every shortcut goes back to its default.", "Reset", forgetRecorded) }], e.pagePosition)}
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
