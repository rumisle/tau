// Connecting to a server: on its own in the window while there is none, and in the settings.

import { Image, signal, Text, untracked, View } from "nsh";
import icon from "../assets/icon.png";
import { hostOf, readAddress } from "../base/server/address";
import { INK, RADIUS, SPACE, TONE, TYPE } from "../base/look";
import { Button, Field, Head, Page } from "./forms";
import { CopyButton, Glint } from "./lines";
import { hidden } from "./secrets";
import { connect, type Tried } from "./server";
import { isList, isObject, isText, stored } from "./stored";

const INSTALL = "curl -fsSL https://github.com/rumisle/tau/releases/latest/download/install.sh | sh";

/** Those of the app before this one, which could have several (move.ts). */
type Other = { origin: string; token?: string; label?: string; machine?: string };
const others = signal<Other[]>([]);
void stored<Other[]>("servers.others", isList((o) => isObject(o) && isText(o.origin))).then((kept) => kept && others.set(kept));

export function Connect(props: { onDone?: () => void }) {
  const address = signal("");
  const token = signal("");
  const tried = signal<Tried>({ words: "" });
  const trying = signal(false);
  /** A newer attempt cancels the one before. */
  let turn = 0;
  const attempt = async (text: string, token?: string) => {
    const mine = ++turn;
    trying.set(true);
    const now = await connect(text, token, () => mine === turn);
    if (mine !== turn) return;
    trying.set(false);
    tried.set(now);
    if (now.done) props.onDone?.();
  };
  const other = async (o: Other) => {
    address.set(o.origin);
    void attempt(o.origin, o.token ?? (await hidden(o.origin)));
  };
  const asks = () => tried().asks;
  const go = () => address().trim() && void attempt(address());
  const give = () => token().trim() && void attempt(untracked(asks)!.origin, token().trim());
  /** If a setup link is pasted, only its address is shown, not the token. */
  let link: string | undefined;
  return (
    /** A fixed height, so that nothing moves when the token field appears. */
    <View style={{ alignSelf: "stretch", height: 184, gap: SPACE.row }}>
      <Field
        id="address"
        value={address()}
        placeholder="Paste a setup link or enter an address"
        autoFocus
        onPaste={(text) => {
          if (readAddress(text)?.token) link = text;
        }}
        onChange={(v) => {
          if (link) {
            const text = link;
            link = undefined;
            address.set(readAddress(text)!.origins[0]);
            void attempt(text);
          } else if (v !== address()) {
            address.set(v);
            turn++;
            trying.set(false);
            tried.set({ words: "" });
          }
        }}
        onSubmit={go}
        action={address().trim() && !trying() && !asks() ? { label: "Connect", run: go } : undefined}
      />
      <If when={asks()}>
        <Field
          id="token"
          value={token()}
          placeholder="Token"
          masked
          autoFocus
          onChange={(v) => {
            token.set(v);
            const at = asks();
            if (at && tried().bad) tried.set({ asks: at, words: `Enter the token for ${hostOf(at.origin)}` });
          }}
          onSubmit={give}
          action={token().trim() && !trying() ? { label: "Connect", run: give } : undefined}
        />
      </If>
      <View style={{ minHeight: 34, paddingHorizontal: SPACE.text }}>
        <If when={trying()} else={<Text style={{ fontSize: 12.5, lineHeight: 17, color: tried().bad ? INK.bad : INK.soft }}>{tried().words}</Text>}>
          <Glint text="Connecting…" />
        </If>
        <If when={asks() && !trying()}>
          <Text style={{ fontSize: 12.5, lineHeight: 17, color: INK.quiet }}>On the server, in <Text style={{ fontFamily: TYPE.mono, fontSize: 11.5 }}>~/.config/tau/token</Text></Text>
        </If>
      </View>
      <If when={!asks() && others().length}>
        <View style={{ gap: SPACE.part }} class="flex-row flex-wrap">
          <Each of={others()} key={(o) => o.origin}>{(o) => <Button quiet label={o().label ?? o().machine ?? hostOf(o().origin)} onPress={() => void other(untracked(o))} />}</Each>
        </View>
      </If>
      <If when={!asks() && !others().length}>
        <View style={{ alignSelf: "stretch", gap: SPACE.part, paddingHorizontal: SPACE.text, paddingVertical: SPACE.row, borderRadius: RADIUS.card, borderCurve: "continuous", backgroundColor: TONE.well }}>
          <Text style={{ fontSize: 12.5, lineHeight: 17, color: INK.soft }}>Don't have one? Install it on Linux; it ends with a link to paste here:</Text>
          <View style={{ gap: SPACE.part }} class="flex-row items-center">
            <Text style={{ numberOfLines: 2, flex: 1, fontFamily: TYPE.mono, fontSize: 11, color: INK.strong }}>{INSTALL}</Text>
            <CopyButton text={() => INSTALL} />
          </View>
        </View>
      </If>
    </View>
  );
}

/** What fills the window while there is no server. */
export const Welcome = () => (
  <View desktop={{ windowDrag: true }} class="flex-1">
    <Page>
      <Image src={icon} style={{ width: 84, height: 84, marginVertical: -8 }} />
      <Head title="Welcome to tau" words="Your agents run on a server of yours. This app is where you talk to them." />
      <Connect />
    </Page>
  </View>
);
