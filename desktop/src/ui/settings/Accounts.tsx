import { effect, signal, Text, untracked, View } from "nsh";
import { Menu as NativeMenu } from "nsh/desktop";
import { INK, SPACE } from "../../look";
import { failed } from "../../notice";
import { type Account, type Limit, serviceName, titleOfAccount } from "../../server/accounts";
import type { Link } from "../../server/link";
import { type Chosen, Login, Ways } from "../chat/SignIn";
import { ProviderLogo } from "../chat/Provider";
import { IconButton } from "../chat/parts";
import { Actions, Empty, Group, Press, rename, Row, SET, sure } from "./parts";

const DAY = 86_400;

export function Accounts(props: { link: Link }) {
  const link = untracked(() => props.link);
  void link.runs.followAccounts();
  const adding = signal<"where" | Chosen | null>(null);
  const tell = (method: string, params: Record<string, unknown>, what: string) => void link.tell(method, params).catch(failed(what));
  const state = () => link.runs.accounts();
  const again = (a: Account) => {
    const provider = state()?.providers.find((p) => p.id === a.provider);
    if (provider) adding.set({ provider, way: a.type, name: serviceName(provider, a.type), detail: "" });
  };
  const menu = (a: Account, at?: { x: number; y: number }) =>
    void NativeMenu.popup(
      [
        ...(a.active ? [] : [{ label: "Use This Account", onSelect: () => tell("accounts.use", { id: a.id }, "Couldn't switch accounts") }]),
        ...(a.problem || a.type === "api_key" ? [] : [{ label: "Refresh Usage", onSelect: () => tell("accounts.refresh", { id: a.id }, "Couldn't refresh the usage") }]),
        { label: "Sign In Again…", onSelect: () => again(a) },
        { label: "Rename…", onSelect: () => void rename("Rename Account", a.label ?? "", a.email ?? "Name", (label) => tell("accounts.rename", { id: a.id, label }, "Couldn't rename the account")) },
        { type: "separator" as const },
        { label: "Sign Out…", onSelect: () => sure(`Sign out of ${titleOfAccount(a)}?`, "Chats on it can't go on until it signs in again.", "Sign Out", () => tell("accounts.remove", { id: a.id }, "Couldn't sign out")) },
      ],
      at,
    );
  const services = () => {
    const all = state()?.accounts ?? [];
    return [...new Set(all.map((a) => a.provider))].map((id) => all.filter((a) => a.provider === id).sort((a, b) => Number(b.active) - Number(a.active)));
  };
  return (
    <If
      when={adding()}
      else={
        <If when={state()} else={<Empty>Loading…</Empty>}>
          <Each of={services()} key={(s) => s[0].provider}>
            {(of) => (
              <Group title={serviceName({ id: of()[0].provider, name: of()[0].providerName }, of()[0].type)}>
                <Each of={of()} key={(a) => a.id}>
                  {(a) => (
                    <View onContextMenu={(e) => menu(a(), e.pagePosition)}>
                      <Row
                        label={titleOfAccount(a())}
                        detail={a().problem ? "Sign in again" : [a().type === "api_key" ? "API key" : a().plan, of().length > 1 && a().active ? "In use" : ""].filter(Boolean).join(", ")}
                        bad={!!a().problem}
                        lead={<ProviderLogo provider={a().provider} size={20} color={INK.strong} />}
                      >
                        <IconButton icon="more" label="Account Actions" onPress={() => menu(a())} />
                      </Row>
                      <If when={a().usage?.windows.length}>
                        <View style={{ paddingLeft: 2 * SPACE.row + 20, paddingRight: SPACE.row, paddingTop: SPACE.line, paddingBottom: SPACE.text, gap: SPACE.row }}>
                          <Each of={a().usage!.windows} key={(l) => l.id}>
                            {(l) => <LimitRow limit={l()} />}
                          </Each>
                        </View>
                      </If>
                    </View>
                  )}
                </Each>
              </Group>
            )}
          </Each>
          <If when={state()?.ambient.length}>
            <Group title="From the Server's Environment">
              <Each of={state()?.ambient ?? []} key={(a) => a.provider}>
                {(a) => <Row label={a().providerName} detail={a().source} lead={<ProviderLogo provider={a().provider} size={20} color={INK.strong} />} />}
              </Each>
            </Group>
          </If>
          <If
            when={services().length || state()?.ambient.length}
            else={
              <Empty act={{ label: "Add Account…", run: () => adding.set("where") }}>No accounts</Empty>
            }
          >
            <Actions>
              <Press label="Add Account…" onPress={() => adding.set("where")} />
            </Actions>
          </If>
        </If>
      }
    >
      <View style={{ minHeight: 440 }}>
        <If when={adding() !== "where" ? (adding() as Chosen) : null} else={<Ways state={state()} focused later="Cancel" onChoose={(c) => adding.set(c)} onLater={() => adding.set(null)} />}>
          {(c) => <Login link={link} chosen={c()} focused onLeave={(added) => adding.set(added ? null : "where")} />}
        </If>
      </View>
    </If>
  );
}

/** The share of its period that has passed. */
const goneOf = (l: Limit, now: number) => (l.resetsAt === undefined || !l.seconds ? undefined : 100 * Math.min(1, Math.max(0, 1 - (l.resetsAt - now) / 1000 / l.seconds)));

/** `ahead`: at this pace it runs out before it resets. */
function levelOf(l: Limit, now: number): "fine" | "ahead" | "high" {
  const used = l.usedPercent ?? 0;
  if (used >= 90) return "high";
  const gone = goneOf(l, now);
  if (gone === undefined || !l.seconds) return "fine";
  return used >= (l.seconds > DAY ? 30 : 50) && used > gone + 15 ? "ahead" : "fine";
}

function until(at: number, now: number) {
  const s = Math.max(0, (at - now) / 1000);
  const [d, h, m] = [Math.floor(s / DAY), Math.floor((s % DAY) / 3600), Math.floor((s % 3600) / 60)];
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${Math.max(1, m)}m`;
}

function LimitRow(props: { limit: Limit }) {
  const l = () => props.limit;
  const now = signal(Date.now());
  effect(() => {
    const timer = setInterval(() => now.set(Date.now()), 30_000);
    return () => clearInterval(timer);
  });
  const colour = () => ({ fine: INK.accent, ahead: INK.warm, high: INK.bad })[levelOf(l(), now())];
  const gone = () => {
    const at = goneOf(l(), now());
    return at !== undefined && at > 0 && at < 100 ? at : undefined;
  };
  return (
    <View style={{ gap: SPACE.near }}>
      <View style={{ gap: SPACE.part }} class="flex-row">
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 11.5, color: INK.soft }}>{l().title ?? l().label}</Text>
        <Text style={{ fontVariant: ["tabular-nums"], fontSize: 11.5, color: INK.quiet }}>
          {[l().amount, l().resetsAt !== undefined && l().resetsAt! > now() ? `resets in ${until(l().resetsAt!, now())}` : ""].filter(Boolean).join(", ")}
        </Text>
        <If when={l().usedPercent !== undefined}>
          <Text style={{ minWidth: 34, textAlign: "right", fontVariant: ["tabular-nums"], fontSize: 11.5, fontWeight: "500", color: INK.text }}>{`${l().usedPercent! >= 100 ? 100 : Math.min(99, Math.round(l().usedPercent!))}%`}</Text>
        </If>
      </View>
      <If when={l().usedPercent !== undefined}>
        <View style={{ height: 5, borderRadius: 2.5, backgroundColor: SET.track }}>
          <View style={{ width: `${Math.min(100, Math.max(0, l().usedPercent!))}%`, minWidth: 5, height: 5, borderRadius: 2.5, backgroundColor: colour() }} />
          <If when={gone()}>{(at) => <View style={{ position: "absolute", left: `${at()}%`, top: -3, bottom: -3, width: 2, marginLeft: -1, borderRadius: 1, backgroundColor: INK.quiet }} />}</If>
        </View>
      </If>
    </View>
  );
}
