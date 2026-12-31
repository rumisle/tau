import { signal, Text, View } from "nsh";
import { call, commands, extension, open, pages, read } from "tau";
import { INK, QUIET, RADIUS, SPACE } from "tau/look";
import { Icon, Input } from "tau/ui";
import { add, items, remove } from "./contract";

const WIDTH = 460;

/** A page like any chat's: in a tab, in a pane beside a chat, or in a window of its own. */
export default extension((tau) => {
  tau.add(pages, { kind: "shopping", title: () => "Shopping List", icon: () => "checks", Draw: () => <Shopping /> });
  tau.add(commands, { id: "open", title: "Open Shopping List", keys: "alt+mod+l", run: () => open({ kind: "shopping", key: "list" }, "beside") });
});

function Shopping() {
  const text = signal("");
  const put = async () => {
    const it = text().trim();
    if (!it) return;
    text.set("");
    await call(add, { text: it });
  };
  return (
    <View class="self-center" style={{ width: "100%", maxWidth: WIDTH, padding: SPACE.row }}>
      <Each of={read(items) ?? []} key={(x) => x.id}>
        {(x) => (
          <View onPress={() => call(remove, { id: x().id })} role="button" accessibilityLabel={`Got ${x().text}`} class="flex-row items-center" style={{ minHeight: 30, paddingHorizontal: SPACE.part, gap: SPACE.part, borderRadius: RADIUS.row, borderCurve: "continuous" }} hoverStyle={QUIET.hover}>
            <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: INK.faint }} />
            <Text style={{ flex: 1, paddingVertical: SPACE.near, fontSize: 13, lineHeight: 17, color: INK.text }}>{x().text}</Text>
          </View>
        )}
      </Each>
      <View class="flex-row items-center" style={{ height: 30, paddingHorizontal: SPACE.part, gap: SPACE.part }}>
        <Icon name="plus" size={14} color={INK.quiet} />
        <Input class="flex-1" value={text()} placeholder="Add something" accessibilityLabel="Add to the shopping list" onChange={(e) => text.set(e.value)} onSubmit={put} />
      </View>
    </View>
  );
}
