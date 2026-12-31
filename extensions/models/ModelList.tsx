import { computed, signal } from "nsh";
import { tokens } from "tau/lines";
import { ICON, INK } from "tau/look";
import * as M from "tau/models";
import { Empty, go, Group, Row, Search, Value } from "tau/settings";
import { Icon, ProviderLogo, providerName } from "tau/ui";

export function ModelList(props: { value?: { provider: string; modelId: string }; onPick: (model: M.Model) => void }) {
  const query = signal("");
  const groups = computed(() => {
    const shown = M.search(M.real(), query());
    return [...new Set(shown.map((m) => m.provider))]
      .map((provider) => ({ provider, models: shown.filter((m) => m.provider === provider) }));
  });
  const on = (m: M.Model) => m.provider === props.value?.provider && m.id === props.value.modelId;
  return (
    <>
      <Search line value={query()} placeholder="Search models" onChange={(v) => query.set(v)} onSubmit={() => groups()[0] && props.onPick(groups()[0].models[0])} />
      <If when={!groups().length}>
        <Empty act={M.real().length ? undefined : { label: "Open Accounts", run: () => go("accounts") }}>{M.real().length ? "No results" : "Sign in to a provider first"}</Empty>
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
