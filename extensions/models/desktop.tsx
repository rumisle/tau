import { commands, current, extension, failed, read, settingsGroups, settingsPages } from "tau";
import * as M from "tau/models";
import { Choose, go, Row, step, Value } from "tau/settings";
import { composerTools, fieldOf } from "extensions/chat";
import { ModelList } from "./contract";
import { ModelList as Drawn } from "./ModelList";
import { ModelPicker, picking } from "./ModelPicker";

const set = (patch: M.Patch) => void M.configure(patch).catch(failed("Couldn't change the setting"));
const field = (w: string) => read(fieldOf)?.(current(w));
const LEVELS = M.LEVELS.map((l) => ({ value: l as string, label: M.LEVEL_NAMES[l] }));

export default extension((tau) => {
  tau.add(composerTools, { side: "left", order: 10, Draw: (props) => <ModelPicker view={props.chat} over={props.over} focus={props.focus} /> });
  tau.draw(ModelList, (props) => <Drawn value={props.value} onPick={props.onPick} />);
  const model = () => M.start()?.model;
  tau.add(settingsGroups, {
    page: "server",
    title: "New Chats",
    order: 1,
    finds: ["Default Model", "Thinking"],
    Draw: () => (
      <>
        <Row label="Default model" more onPress={() => go("models")}>
          <Value>{model()?.name ?? ""}</Value>
        </Row>
        <Row label="Thinking">
          <Choose label="Thinking" of={LEVELS.filter((l) => !model()?.levels.length || model()!.levels.includes(l.value as M.Level))} value={M.settings()?.defaultThinkingLevel} none={M.LEVEL_NAMES[(M.settings()?.defaultThinkingLevel ?? "off") as M.Level]} onPick={(v) => set({ defaultThinkingLevel: v })} />
        </Row>
      </>
    ),
  });
  tau.add(settingsPages, {
    title: "Default Model",
    icon: "sparkles",
    tint: ["#b07cff", "#6a3df0"],
    of: "server",
    under: "server",
    Draw: () => <Drawn value={model() && M.keyOf(model()!)} onPick={(m) => void M.configure({ defaultModel: M.keyOf(m) }).then(() => step(-1), failed("Couldn't set the default model"))} />,
  });
  tau.add(commands, { id: "change", title: "Change Model…", order: 28, pane: true, keys: "shift+mod+m", finds: "Thinking", more: true, can: (w) => !!field(w), run: (w) => picking.set(field(w)) });
});
