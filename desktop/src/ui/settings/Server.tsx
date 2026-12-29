import { signal, untracked, View } from "nsh";
import * as C from "../../chat";
import * as M from "../../models";
import { failed } from "../../notice";
import { ask } from "../../server/address";
import { addServer, type Link, labelOf, type Settings, type Status } from "../../server/link";
import { go, leave, step } from "../../settings";
import * as S from "../../state";
import { THIS_COMPUTER } from "../../system";
import { ConnectForm } from "../Setup";
import { Models } from "./Models";
import { Badge, Choose, lively, Group, Press, Row, Toggle, Value, Words } from "./parts";

export const STATUS: Record<Status, string> = { online: "Connected", connecting: "Connecting…", offline: "Can't reach it. Retrying…", refused: "The token is no longer valid" };

export const AddServer = () => (
  <View>
    <ConnectForm
      onDone={(link) => {
        S.sessionOn(S.workspace().windows[0].id, link.name);
        leave("server", link.name);
      }}
    />
  </View>
);

const LEVELS = M.LEVELS.map((l) => ({ value: l as string, label: M.LEVEL_NAMES[l] }));
const RATIOS = [0.5, 0.7, 0.8, 0.9, 0.95];
const CAPS = [200_000, 400_000, 700_000, 1_000_000];
const WARMING: { value: NonNullable<Settings["cacheWarming"]>; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "streaming", label: "While working" },
  { value: "idle", label: "Also when idle" },
];
const tokens = (n: number) => (n >= 1_000_000 ? `${n / 1_000_000}M tokens` : `${n / 1000}k tokens`);
const zoneHere = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const city = (zone: string) => zone.split("/").at(-1)!.replaceAll("_", " ");

export function Server(props: { link: Link }) {
  const link = untracked(() => props.link);
  const now = () => link.runs.settings();
  const set = (patch: Parameters<Link["runs"]["set"]>[0]) => void link.runs.set(patch).catch(failed("Couldn't change the setting"));
  const model = () => link.runs.start()?.model;
  const zones = () => {
    const own = now()?.systemTimeZone;
    const at = now()?.timeZone;
    return [
      ...(own ? [{ value: "", label: `Server's (${city(own)})` }] : []),
      ...(zoneHere && zoneHere !== own ? [{ value: zoneHere, label: `${THIS_COMPUTER}'s (${city(zoneHere)})` }] : []),
      ...(at && at !== zoneHere ? [{ value: at, label: city(at) }] : []),
    ];
  };
  const compaction = () => now()?.compaction ?? { enabled: false, ratio: 0.9, maxTokens: 700_000 };
  const remove = () => void C.removeHost(S.workspace().windows[0].id, link.name, () => leave("general"));
  const wrong = signal("");
  const enter = async (token: string) => {
    if (!token) return;
    wrong.set("Connecting…");
    const answer = await ask({ origin: link.config.origin, token });
    if (answer === "ok") addServer({ origin: link.config.origin, token });
    else wrong.set(answer === "token" ? "Incorrect token" : "Can't reach it");
  };
  return (
    <>
      <Group>
        <Row strong label={labelOf(link.name)} detail={STATUS[link.status()]} bad={link.status() === "refused"} lead={<Badge round icon="server" size={32} tint={link.status() === "online" ? lively() : ["#a9aeb5", "#7d838b"]} />}>
          <Press bad label="Remove…" onPress={remove} />
        </Row>
        <Row label="Name">
          <Words label="Name" value={link.label()} placeholder={link.config.machine ?? link.name} onSet={(to) => link.know({ label: to && to !== link.config.machine ? to : undefined })} />
        </Row>
        <Row label="Address">
          <Value>{link.name}</Value>
        </Row>
        <If when={link.config.token || link.status() === "refused"}>
          <Row label="Token" detail={wrong() || undefined}>
            <Words label="Token" value="" masked placeholder={link.status() === "refused" ? "New token" : "Change"} onSet={(to) => void enter(to)} />
          </Row>
        </If>
      </Group>
      <If when={now()}>
        <Group title="New Chats">
          <Row label="Default model" more onPress={() => go("model", link.name)}>
            <Value>{model()?.name ?? ""}</Value>
          </Row>
          <Row label="Thinking">
            <Choose label="Thinking" of={LEVELS.filter((l) => !model()?.levels.length || model()!.levels.includes(l.value as M.Level))} value={now()?.defaultThinkingLevel} none={M.LEVEL_NAMES[(now()?.defaultThinkingLevel ?? "off") as M.Level]} onPick={(v) => set({ defaultThinkingLevel: v })} />
          </Row>
        </Group>
        <Group title="Context" words="A full context is replaced by a summary and the latest messages">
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
            <Choose label="Keep the prompt cache warm" of={WARMING} value={now()?.cacheWarming} onPick={(cacheWarming) => set({ cacheWarming })} />
          </Row>
        </Group>
        <Group title="Agents">
          <Row label="Subagent depth">
            <Choose label="Subagent depth" of={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: n === 1 ? "1 level" : `${n} levels` }))} value={now()?.subagentDepth} none={`${now()?.subagentDepth ?? ""} levels`} onPick={(subagentDepth) => set({ subagentDepth })} />
          </Row>
          <Row label="Time zone">
            <Choose label="Time zone" of={zones()} value={now()?.timeZone ?? ""} onPick={(timeZone) => set({ timeZone: timeZone || null })} />
          </Row>
        </Group>
      </If>
    </>
  );
}

export function DefaultModel(props: { link: Link }) {
  const link = untracked(() => props.link);
  const model = () => link.runs.start()?.model;
  return <Models link={link} value={model() && M.keyOf(model()!)} onPick={(m) => void link.runs.startWith(m).then(() => step(-1), failed("Couldn't set the default model"))} />;
}
