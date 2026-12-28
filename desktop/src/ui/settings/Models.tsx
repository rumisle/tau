import { computed, signal, untracked } from "nsh";
import { ICON, INK } from "../../look";
import * as M from "../../models";
import type { Link } from "../../server/link";
import { tokens } from "../chat/parts";
import { go } from "../../settings";
import { ProviderLogo, providerName } from "../chat/Provider";
import { Icon } from "../Icon";
import { Empty, Group, Row, Search, Value } from "./parts";

export function Models(props: { link: Link; value?: { provider: string; modelId: string }; onPick: (model: M.Model) => void }) {
  const link = untracked(() => props.link);
  const query = signal("");
  const groups = computed(() => {
    const mine = new Set(link.runs.accounts()?.accounts.map((a) => a.provider));
    const shown = M.search(link.runs.real(), query());
    return [...new Set(shown.map((m) => m.provider))]
      .sort((a, b) => Number(mine.has(b)) - Number(mine.has(a)))
      .map((provider) => ({ provider, models: shown.filter((m) => m.provider === provider) }));
  });
  const on = (m: M.Model) => m.provider === props.value?.provider && m.id === props.value.modelId;
  return (
    <>
      <Search line value={query()} placeholder="Search models" onChange={(v) => query.set(v)} onSubmit={() => groups()[0] && props.onPick(groups()[0].models[0])} />
      <If when={!groups().length}>
        <Empty act={link.runs.real().length ? undefined : { label: "Open Accounts", run: () => go("accounts") }}>{link.runs.real().length ? "No results" : "Sign in to a provider first"}</Empty>
      </If>
      <Each of={groups()} key={(g) => g.provider}>
        {(g) => (
          <Group title={providerName(g().provider)}>
            <Each of={g().models} key={(m) => M.refOf(m)}>
              {(m) => (
                <Row label={m().name} lead={<ProviderLogo provider={m().provider} size={ICON.lead} color={INK.strong} />} onPress={() => props.onPick(m())}>
                  {on(m()) ? <Icon name="check" size={ICON.check} color={INK.accent} /> : null}
                  <Value>{tokens(m().window)}</Value>
                </Row>
              )}
            </Each>
          </Group>
        )}
      </Each>
    </>
  );
}
