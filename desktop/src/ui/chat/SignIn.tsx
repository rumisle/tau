// Signing in to a model provider. The server runs the login (docs/accounts.md); this shows its messages and sends the
// answers.

import { batch, Clipboard, computed, effect, List, openUrl, signal, Text, untracked, View } from "nsh";
import { BUTTON, ICON, INK, MENU, RADIUS, RAISED, SPACE, TYPE } from "../../look";
import * as M from "../../models";
import { failed, say } from "../../notice";
import { type AccountsState, type LoginSession, lastOf, waysIn, type Way } from "../../server/accounts";
import type { Link } from "../../server/link";
import { errorText, reasonOf } from "../../server/words";
import { Icon } from "../Icon";
import { Button, Field, Head, Later, Page, useKeys } from "../Page";
import { Glint } from "./parts";
import { ProviderLogo, providerName } from "./Provider";
import { thin } from "../../theme";

const FIRST = 3;
const ROW = MENU.tabRow;
const LINE = MENU.row;
const LIST = 264;
/** New models can take a moment to appear after signing in. */
const LOOK = 1500;

export type Chosen = ReturnType<typeof waysIn>[number];

export function SignIn(props: { link: Link; focused: boolean; onLater: () => void }) {
  const link = untracked(() => props.link);
  void link.runs.followAccounts();
  const chosen = signal<Chosen | null>(null);
  /** The user is adding another account, although models are available. */
  const adding = signal(false);
  const signedIn = () => !!link.runs.accounts()?.accounts.length || !!link.runs.accounts()?.ambient.length;
  effect(() => {
    if (!signedIn() || link.runs.real().length) return;
    const timer = setInterval(() => void link.runs.lookForModels(), LOOK);
    return () => clearInterval(timer);
  });
  return (
    <If
      when={chosen()}
      else={
        <If when={signedIn() && !adding()} else={<Ways state={link.runs.accounts()} focused={props.focused} onChoose={(c) => chosen.set(c)} onLater={props.onLater} />}>
          <Models link={link} onAnother={() => adding.set(true)} onLater={props.onLater} />
        </If>
      }
    >
      {(c) => (
        <Login
          link={link}
          chosen={c()}
          focused={props.focused}
          onLeave={(added) => {
            if (added) adding.set(false);
            chosen.set(null);
            if (added) void link.runs.lookForModels();
          }}
        />
      )}
    </If>
  );
}

export function Ways(props: { state: AccountsState | undefined; focused: boolean; onChoose: (c: Chosen) => void; later?: string; onLater: () => void }) {
  const all = signal(false);
  const query = signal("");
  const few = () => batch(() => (all.set(false), query.set("")));
  useKeys(() => props.focused && all(), { escape: few }, "always");
  const ways = computed(() => waysIn(props.state?.providers ?? []));
  const shown = computed(() => {
    if (!all()) return ways().slice(0, FIRST);
    const words = query().toLowerCase().split(/\s+/).filter(Boolean);
    return ways().filter((w) => words.every((x) => `${w.name} ${w.provider.name} ${w.detail}`.toLowerCase().includes(x)));
  });
  return (
    <Page>
      <Head icon="sparkles" tint={["#b07cff", "#6a3df0"]} title="Sign In to a Provider" />
      <If when={all()}>
        <Field value={query()} onChange={(v) => query.set(v)} placeholder="Search providers" autoFocus onSubmit={() => shown()[0] && props.onChoose(shown()[0])} />
      </If>
      <View style={{ alignSelf: "stretch", ...(all() ? { height: LIST } : {}) }}>
        <List each={shown()} keyExtractor={(c) => `${c.provider.id}/${c.way}`} estimatedItemSize={ROW + SPACE.near} fadingEdgeLength={all() ? { start: 0, end: 28 } : undefined} scrollable={all()} style={all() ? { flex: 1 } : { height: shown().length * (ROW + SPACE.near) }}>
          {(c) => <Choice logo={c().provider.id} name={c().name} detail={c().detail} onPress={() => props.onChoose(c())} />}
        </List>
      </View>
      <View style={{ gap: SPACE.part }} class="flex-row items-center">
        <If when={ways().length > FIRST}>
          <Later label={all() ? "Back" : "More…"} onPress={() => (all() ? few() : all.set(true))} />
        </If>
        <Later label={props.later ?? "Skip"} onPress={props.onLater} />
      </View>
    </Page>
  );
}

function Choice(props: { logo: string; name: string; detail?: string; onPress: () => void }) {
  return (
    <View style={{ paddingBottom: SPACE.near }}>
      <View
        onPress={props.onPress}
        role="button"
        accessibilityLabel={props.name}
        style={{ height: ROW, paddingLeft: SPACE.text - 2, paddingRight: SPACE.text - 2, gap: SPACE.row, borderRadius: RADIUS.card, borderCurve: "continuous", backgroundColor: BUTTON.rest }}
        hoverStyle={BUTTON.hover}
        activeStyle={BUTTON.held}
        class="flex-row items-center"
      >
        <ProviderLogo provider={props.logo} size={18} color={INK.strong} />
        <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: 13.5, fontWeight: "500", color: INK.text }}>{props.name}</Text>
        <View class="flex-1" />
        <Text style={{ fontSize: 12, color: INK.quiet }}>{props.detail ?? ""}</Text>
        <Icon name="chevron" size={ICON.more} color={INK.faint} />
      </View>
    </View>
  );
}

export function Login(props: { link: Link; chosen: Chosen; focused: boolean; onLeave: (added: boolean) => void }) {
  const { link, chosen } = untracked(() => ({ link: props.link, chosen: props.chosen }));
  const id = signal<string | null>(null);
  const wrong = signal("");
  const answered = signal<string | undefined>(undefined);
  const typed = signal("");
  const opened = signal(false);
  let pasted = false;
  const login = (): LoginSession | undefined => link.runs.accounts()?.logins.find((l) => l.id === id());
  const start = () => {
    id.set(null);
    wrong.set("");
    answered.set(undefined);
    typed.set("");
    opened.set(false);
    void link
      .tell<{ login: string }>("accounts.login", { provider: chosen.provider.id, type: chosen.way })
      .then((l) => id.set(l.login))
      .catch((e: Error) => wrong.set(errorText(e.message)));
  };
  start();
  effect(() => {
    const done = login()?.done;
    if (!done) return;
    untracked(() => ("accountId" in done ? props.onLeave(true) : "error" in done ? wrong.set(pasted ? "That code didn't work. Copy it again from the page." : reasonOf(done.error)) : props.onLeave(false)));
  });
  // Tells the server to stop waiting.
  effect(() => () => {
    const l = untracked(login);
    if (l && !l.done) void link.tell("accounts.cancel", { login: l.id }).catch(() => {});
  });
  const code = () => lastOf(login(), "device_code");
  const url = () => code()?.verificationUri ?? lastOf(login(), "auth_url")?.url;
  const host = () => /^https?:\/\/(?:www\.)?([^/?#]+)/.exec(url() ?? "")?.[1] ?? "the page";
  const prompt = () => {
    const p = login()?.prompt;
    return p && p.id !== answered() ? p : undefined;
  };
  const go = () => {
    const c = code();
    if (c) void Clipboard.writeText(c.userCode);
    opened.set(true);
    void openUrl(url()!).catch(failed("Couldn't open the page"));
  };
  /** Some questions accept an empty answer ("blank for github.com"). */
  const mayBeBlank = () => prompt()?.type === "text";
  const send = (value: string) => {
    const [l, p] = [login(), prompt()];
    if (!l || !p || (!value.trim() && !mayBeBlank())) return;
    pasted = p.type === "manual_code";
    answered.set(p.id);
    typed.set("");
    void link.tell("accounts.answer", { login: l.id, prompt: p.id, value: value.trim() }).catch((e: Error) => {
      answered.set(undefined);
      say(errorText(e.message));
    });
  };
  useKeys(() => props.focused, { enter: () => (wrong() ? start() : url() && !opened() ? go() : undefined) });
  useKeys(() => props.focused, { escape: () => props.onLeave(false) }, "always");
  const words = () => {
    if (wrong()) return wrong();
    if (code()) return `Enter this code at ${host()}`;
    if (url() && prompt()?.type === "manual_code") {
      return chosen.provider.id === "anthropic" ? "Sign in, then paste the code here." : "Sign in, then paste the last page's address here, even if it doesn't load.";
    }
    if (url()) return "";
    // The provider's own words are written for a terminal.
    return prompt()?.type === "secret" ? "" : (prompt()?.message ?? "");
  };
  return (
    <Page>
      <View style={{ width: 64, height: 64, borderRadius: 15, borderCurve: "continuous", ...RAISED.high }} class="items-center justify-center">
        <ProviderLogo provider={chosen.provider.id} size={34} color={INK.strong} />
      </View>
      <Head title={`Sign In to ${chosen.name}`} words={words()} bad={!!wrong()} />
      <If when={!wrong()} else={<Button label="Try Again" onPress={start} />}>
        <If when={code()}>
          {(c) => (
            <Text style={{ fontFamily: TYPE.mono, fontSize: 30, fontWeight: "600", letterSpacing: 3, color: INK.text }}>
              {c().userCode}
            </Text>
          )}
        </If>
        <If when={url()}>
          <Button label={code() ? "Copy Code and Open Browser" : "Open Browser"} quiet={opened()} onPress={go} />
        </If>
        <If when={prompt()?.options}>
          {(options) => (
            <View style={{ alignSelf: "stretch" }}>
              <Each of={options()} key={(o) => o.id}>
                {(o) => <Choice logo={chosen.provider.id} name={o().label} detail={o().description} onPress={() => send(o().id)} />}
              </Each>
            </View>
          )}
        </If>
        <If when={prompt() && prompt()!.type !== "select"}>
          <Field
            value={typed()}
            onChange={(v) => typed.set(v)}
            masked={prompt()?.type === "secret"}
            placeholder={prompt()?.type === "secret" ? "API key" : prompt()?.type === "manual_code" ? "Paste here" : (prompt()?.placeholder ?? "")}
            autoFocus={!url()}
            onSubmit={() => (typed().trim() || mayBeBlank() ? send(typed()) : url() && !opened() ? go() : undefined)}
            action={typed().trim() || mayBeBlank() ? { label: "Continue", run: () => send(typed()) } : undefined}
          />
        </If>
        <If when={!prompt()}>
          <Glint text={answered() ? "Checking…" : (lastOf(login(), "progress")?.message ?? (url() ? "Waiting for sign-in…" : "Starting…"))} />
        </If>
      </If>
      <Later label="Back" onPress={() => props.onLeave(false)} />
    </Page>
  );
}

function Models(props: { link: Link; onAnother: () => void; onLater: () => void }) {
  const link = untracked(() => props.link);
  return (
    <Page>
      <Head icon="sparkles" tint={["#b07cff", "#6a3df0"]} title="Default Model" />
      <If when={link.runs.real().length} else={<Glint text="Loading models…" />}>
        <ModelList link={link} onPick={(m) => link.runs.startWith(m).catch(failed("Couldn't set the default model"))} />
      </If>
      <View style={{ gap: SPACE.part }} class="flex-row items-center">
        <Later label="Add Provider" onPress={props.onAnother} />
        <Later label="Skip" onPress={props.onLater} />
      </View>
    </Page>
  );
}

export function ModelList(props: { link: Link; value?: { provider: string; modelId: string }; height?: number; onPick: (model: M.Model) => unknown }) {
  const link = untracked(() => props.link);
  const query = signal("");
  const at = signal(0);
  const busy = signal(false);
  const most = () => props.height ?? LIST;
  const all = computed(() => {
    const mine = new Set(link.runs.accounts()?.accounts.map((a) => a.provider));
    return [...link.runs.real()].sort((a, b) => Number(mine.has(b.provider)) - Number(mine.has(a.provider)));
  });
  const shown = computed(() => M.search(all(), query()));
  const pick = async (model: M.Model | undefined) => {
    if (!model || busy()) return;
    busy.set(true);
    await props.onPick(model);
    busy.set(false);
  };
  return (
    <>
      <Field
        value={query()}
        onChange={(v) => {
          query.set(v);
          at.set(0);
        }}
        placeholder="Search models"
        autoFocus
        onStep={(d) => at.set(Math.max(0, Math.min(shown().length - 1, at() + d)))}
        onSubmit={() => void pick(shown()[at()])}
      />
      <List each={shown()} keyExtractor={(m) => M.refOf(m)} estimatedItemSize={LINE} fadingEdgeLength={{ start: 0, end: all().length * LINE > most() ? 28 : 0 }} style={{ alignSelf: "stretch", height: Math.min(most(), all().length * LINE) }}>
        {(m, i) => (
          <View
            onPress={() => void pick(m())}
            onMouseMove={() => at.set(i())}
            role="button"
            accessibilityLabel={m().name}
            style={{ height: LINE, paddingHorizontal: SPACE.text - 2, gap: SPACE.part, borderRadius: MENU.highlightRadius, borderCurve: "continuous", backgroundColor: at() === i() ? MENU.highlight : "transparent" }}
            class="flex-row items-center"
          >
            <ProviderLogo provider={m().provider} size={ICON.lead} color={at() === i() ? INK.on : INK.text} />
            <Text style={{ numberOfLines: 1, flex: 1, fontSize: 13, color: at() === i() ? INK.on : INK.text }}>{m().name}</Text>
            <If when={m().provider === props.value?.provider && m().id === props.value?.modelId} else={<Text style={{ fontSize: 12, color: at() === i() ? thin("on-brand", 0.8) : INK.quiet }}>{providerName(m().provider)}</Text>}>
              <Icon name="check" size={ICON.check} color={at() === i() ? INK.on : INK.text} />
            </If>
          </View>
        )}
      </List>
    </>
  );
}
