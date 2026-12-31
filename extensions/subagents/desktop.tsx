import { call, extension, read, settingsGroups } from "tau";
import { isRunning } from "tau/transcript";
import { Choose, Row } from "tau/ui";
import { alsoDoing, items, stepViews, toolLooks, workingUnder } from "extensions/chat";
import { Card } from "./Card";
import { DEEPEST, depth, setDepth } from "./contract.ts";

const levels = (n: number) => (n === 1 ? "1 level" : `${n} levels`);

export default extension((tau) => {
  tau.add(stepViews, { kind: "subagent", Draw: (props) => <If when={props.step.kind === "subagent" ? props.step : undefined}>{(step) => <Card step={step()} />}</If> });
  tau.add(toolLooks, { tool: "subagent", name: "Subagent", icon: "bot", words: true });
  tau.add(alsoDoing, (chat) => {
    const helpers = read(workingUnder)?.(chat) ?? [];
    if (!helpers.length) return undefined;
    const ids = helpers.map((h) => h.id);
    const asked = (read(items)?.(chat) ?? []).flatMap((i) => (i.kind === "turn" ? i.steps.filter((s) => s.kind === "subagent" && isRunning(s) && ids.includes(s.view)) : []));
    return { what: helpers.length === 1 ? `${helpers[0].title.split(":")[0]} working` : `${helpers.length} subagents working`, since: asked.length ? Math.min(...asked.map((s) => s.at)) : undefined };
  });
  tau.add(settingsGroups, {
    page: "server",
    title: "Agents",
    order: 3,
    finds: ["Subagent Depth"],
    Draw: () => (
      <If when={read(depth)} else={<Row label="Subagent depth" detail="The server doesn't have this extension, and keeps to its own setting." />}>
        {(now) => (
          <Row label="Subagent depth">
            <Choose label="Subagent depth" of={Array.from({ length: DEEPEST }, (_, i) => ({ value: i + 1, label: levels(i + 1) }))} value={now()} onPick={(n) => void call(setDepth, n)} />
          </Row>
        )}
      </If>
    ),
  });
});
