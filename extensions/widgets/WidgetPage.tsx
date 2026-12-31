// A widget in its frame, and its versions.

import { effect, openUrl, signal, Text, token, untracked, View, WebView, type WebViewRef } from "nsh";
import { currentWindow } from "nsh/desktop";
import { call, read, server } from "tau";
import { INK, QUIET, SPACE } from "tau/look";
import { dark, shade } from "tau/theme";
import { Icon, type IconName } from "tau/ui";
import { focus } from "tau/workspace";
import { type FromPage, framed } from "./bridge";
import { change, type Json, report, send, source, type State, state, widgets } from "./contract";

const color = (name: Parameters<typeof token>[0]) => `${token(name)}`;
const look = (): Record<string, string> => ({
  "color-scheme": dark() ? "dark" : "light",
  "--text": color("ink"),
  "--quiet": color("quiet"),
  "--accent": color("brand"),
  "--ground": color("solid"),
  "--line": shade(0.12),
  "--card": shade(0.07),
});

/** The versions the user went back to, by widget. */
const older = signal<Record<string, number | undefined>>({});
const newestOf = (id: string) => read(widgets)?.find((x) => x.id === id)?.versions.length ?? 0;
const versionOf = (id: string) => older()[id] ?? newestOf(id);

/** Beside its title, once there is more than one version. */
export function Versions(props: { page: string }) {
  const at = () => versionOf(props.page);
  const all = () => newestOf(props.page);
  const go = (to: number) => older.set({ ...older(), [props.page]: to < all() ? to : undefined });
  return (
    <If when={all() > 1}>
      <View class="flex-row items-center" style={{ marginLeft: SPACE.part, flexShrink: 0 }}>
        <Step icon="chevronLeft" label="Older Version" off={at() < 2} onPress={() => go(at() - 1)} />
        <Text style={{ fontSize: 12, color: INK.quiet, fontVariant: ["tabular-nums"] }}>{`${at()} of ${all()}`}</Text>
        <Step icon="chevron" label="Newer Version" off={at() >= all()} onPress={() => go(at() + 1)} />
      </View>
    </If>
  );
}

export function WidgetPage(props: { page: string; pane: string }) {
  const id = untracked(() => props.page);
  const w = currentWindow().id;
  const it = () => read(widgets)?.find((x) => x.id === id);
  const version = () => versionOf(id);
  const page = signal<{ version: number; html: string } | undefined>(undefined);
  const trouble = signal("");
  effect(() => {
    const v = version();
    const client = server()?.client();
    if (!v || !client || untracked(page)?.version === v) return;
    call(source, { id, version: v }).then(
      (html) => untracked(version) === v && (trouble.set(""), page.set({ version: v, html: framed(html, untracked(look)) })),
      (e) => untracked(version) === v && trouble.set(String(e?.message ?? e)),
    );
  });

  let web: WebViewRef | undefined;
  /** The page that listens. Another one has to say so again. */
  const ready = signal(false);
  const post = (message: object) => web?.postMessage(JSON.stringify(message));
  effect(() => {
    const now = read(state, id);
    if (ready() && now) post({ state: now });
  });
  effect(() => {
    const now = look();
    if (ready()) post({ look: now });
  });
  const answer = (n: number | undefined, asked: Promise<unknown>) => asked.then((is) => post({ n, is }), (e) => post({ n, error: String(e?.message ?? e) }));
  const heard = (m: FromPage) => {
    if (m.ready) {
      ready.set(false);
      ready.set(true);
    }
    if (m.pressed) focus(w, untracked(() => props.pane));
    if (m.link) void openUrl(m.link);
    if (m.patch) void answer(m.n, call(change, { id, patch: m.patch as State }));
    if (m.once) void answer(m.n, call(send, { id, version: untracked(page)?.version ?? 0, value: m.send as unknown as Json, once: m.once }));
    if (m.error) void call(report, { id, version: untracked(page)?.version ?? 0, error: m.error }).catch(() => {});
  };
  return (
    <View class="flex-1">
      <If when={page()} else={<View class="flex-1 items-center justify-center"><Text style={{ fontSize: 13, color: INK.quiet }}>{trouble() || (read(widgets) && !it() ? "This widget is gone" : "")}</Text></View>}>
        <WebView
          ref={(r) => (web = r)}
          testID={`widget:${id}`}
          html={page()!.html}
          // An address of its own, which leads nowhere. Without one the browser keeps from the page what went wrong in it.
          baseUrl={`https://widget-${id}.tau.invalid/`}
          incognito
          style={{ flex: 1 }}
          onMessage={(e) => heard(JSON.parse(e.data) as FromPage)}
          onError={(e) => trouble.set(e.message)}
        />
      </If>
    </View>
  );
}

const Step = (props: { icon: IconName; label: string; off: boolean; onPress: () => void }) => (
  <View onPress={props.onPress} disabled={props.off} role="button" accessibilityLabel={props.label} style={{ width: 20, height: 20, borderRadius: 10 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} disabledStyle={{ opacity: 0.35 }} class="items-center justify-center">
    <Icon name={props.icon} size={13} color={INK.icon} />
  </View>
);
