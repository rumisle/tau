import { commands, current, extension, failed, read, settingsGroups } from "tau";
import { configure, type Patch, type Settings, settings } from "tau/models";
import { Choose, Row, Toggle } from "tau/settings";
import { actions, chatIn, composerTools } from "extensions/chat";
import { ContextRing } from "./ContextRing";

const RATIOS = [0.5, 0.7, 0.8, 0.9, 0.95];
const CAPS = [200_000, 400_000, 700_000, 1_000_000];
const WARMING: { value: NonNullable<Settings["cacheWarming"]>; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "streaming", label: "While working" },
  { value: "idle", label: "Also when idle" },
];
const tokens = (n: number) => (n >= 1_000_000 ? `${n / 1_000_000}M tokens` : `${n / 1000}k tokens`);
const set = (patch: Patch) => void configure(patch).catch(failed("Couldn't change the setting"));
const compaction = () => settings()?.compaction ?? { enabled: false, ratio: 0.9, maxTokens: 700_000 };

export default extension((tau) => {
  tau.add(settingsGroups, {
    page: "server",
    title: "Context",
    words: "A full context is replaced by a summary and the latest messages",
    order: 2,
    finds: ["Auto-Compact", "Prompt Cache"],
    Draw: () => (
      <>
        <Row label="Auto-compact">
          <Toggle label="Auto-compact" on={compaction().enabled} onChange={(enabled) => set({ compaction: { ...compaction(), enabled } })} />
        </Row>
        <If when={compaction().enabled}>
          <Row label="Compact at">
            <Choose label="Compact at" of={RATIOS.map((r) => ({ value: r, label: `${Math.round(r * 100)}% of the window` }))} value={compaction().ratio} none={`${Math.round(compaction().ratio * 100)}% of the window`} onPick={(ratio) => set({ compaction: { ...compaction(), ratio } })} />
          </Row>
          <Row label="No later than">
            <Choose label="No later than" of={CAPS.map((c) => ({ value: c, label: tokens(c) }))} value={compaction().maxTokens} none={tokens(compaction().maxTokens)} onPick={(maxTokens) => set({ compaction: { ...compaction(), maxTokens } })} />
          </Row>
        </If>
        <Row label="Keep the prompt cache warm">
          <Choose label="Keep the prompt cache warm" of={WARMING} value={settings()?.cacheWarming} onPick={(cacheWarming) => set({ cacheWarming })} />
        </Row>
      </>
    ),
  });
  tau.add(composerTools, { side: "right", needsChat: true, Draw: (props) => <ContextRing view={props.chat} /> });
  tau.add(commands, { id: "compact", title: "Compact Context", order: 29, pane: true, can: (w) => !!chatIn(current(w)), run: (w) => read(actions)?.compact(chatIn(current(w))!) });
});
