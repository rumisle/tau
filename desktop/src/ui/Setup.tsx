// The setup pages (src/setup.ts), shown in place of a new tab.

import { effect, Image, keymap, signal, Text, untracked, View } from "nsh";
import icon from "../../assets/icon.png";
import { hintOf } from "../commands";
import { INK, RADIUS, RAISED, SPACE, TONE, TYPE } from "../look";
import { type Link, linkNamed } from "../server/link";
import { allowed, askToNotify } from "../server/notify";
import { readAddress } from "../server/address";
import * as Setup from "../setup";
import * as S from "../state";
import { MAC } from "../system";
import { CopyButton, Glint } from "./chat/parts";
import { SignIn } from "./chat/SignIn";
import { Button, Field, Head, Later, Page, useKeys } from "./Page";
import { Picture, Sketch } from "./Sketch";

export function SetupPage(props: { page: Setup.Page | "wait"; host: string; focused: boolean }) {
  const next = (page: Setup.Page) => () => Setup.pass(page, props.host);
  const focused = () => props.focused;
  return (
    <Each of={[props.page]} key={(p) => p}>
      {(p) => {
        switch (untracked(p)) {
          case "connect":
            return <Connect />;
          case "model":
            return <SignIn link={linkNamed(untracked(() => props.host))!} focused={focused()} onLater={next("model")} />;
          case "tabs":
            return <TabsPage focused={focused()} onNext={next("tabs")} />;
          case "notify":
            return <NotifyPage focused={focused()} onNext={next("notify")} />;
          case "keys":
            return <KeysPage focused={focused()} onNext={next("keys")} />;
          default:
            return null;
        }
      }}
    </Each>
  );
}

const INSTALL = "curl -fsSL https://github.com/rumisle/tau/releases/latest/download/install.sh | sh";

function Connect() {
  const w = S.here();
  return (
    <Page>
      <Image src={icon} style={{ width: 84, height: 84, marginVertical: -8 }} />
      <Head title="Welcome to tau" words="Your agents run on a server of yours. This app is where you talk to them." />
      <ConnectForm onDone={(link) => S.sessionOn(w, link.name)} />
    </Page>
  );
}

export function ConnectForm(props: { onDone: (link: Link) => void }) {
  const to = Setup.connector((link) => props.onDone(link));
  const address = signal("");
  const token = signal("");
  const state = to.state;
  const asks = () => !!state().token;
  const trying = () => !!state().trying;
  /** If a setup link is pasted, only its address is shown, not the token. */
  let link: string | undefined;
  const go = () => address().trim() && void to.go(address());
  const give = () => token().trim() && void to.give(token().trim());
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
            void to.go(text);
          } else if (v !== address()) {
            address.set(v);
            to.rest();
          }
        }}
        onSubmit={go}
        action={address().trim() && !trying() && !asks() ? { label: "Connect", run: go } : undefined}
      />
      <If when={asks()}>
        <Field id="token" value={token()} placeholder="Token" masked autoFocus onChange={(v) => (token.set(v), to.again())} onSubmit={give} action={token().trim() && !trying() ? { label: "Connect", run: give } : undefined} />
      </If>
      <View style={{ minHeight: 34, paddingHorizontal: SPACE.text }}>
        <If when={trying()} else={<Text style={{ fontSize: 12.5, lineHeight: 17, color: state().bad ? INK.bad : INK.soft }}>{state().words}</Text>}>
          <Glint text={state().words} />
        </If>
        <If when={asks() && !trying()}>
          <Text style={{ fontSize: 12.5, lineHeight: 17, color: INK.quiet }}>On the server, in <Text style={{ fontFamily: TYPE.mono, fontSize: 11.5 }}>~/.config/tau/token</Text></Text>
        </If>
      </View>
      <If when={!asks()}>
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

function TabsPage(props: { focused: boolean; onNext: () => void }) {
  useKeys(() => props.focused, { enter: props.onNext, left: () => S.setStyle("tabs"), right: () => S.setStyle("sidebar") });
  return (
    <Page>
      <Head icon="layers" tint={["#6fb1ff", "#0a63ef"]} title="Tab Layout" />
      <View style={{ gap: SPACE.page }} class="flex-row">
        <Each of={[{ tabs: "tabs" as const, label: "Top" }, { tabs: "sidebar" as const, label: "Sidebar" }]}>
          {(l) => (
            <Picture size={2.4} label={l().label} on={S.style() === l().tabs} onPress={() => S.setStyle(l().tabs)}>
              <Sketch size={2.4} tabs={l().tabs} />
            </Picture>
          )}
        </Each>
      </View>
      <Button label="Continue" onPress={props.onNext} />
    </Page>
  );
}

function NotifyPage(props: { focused: boolean; onNext: () => void }) {
  const asking = signal(false);
  const allow = async () => {
    if (asking()) return;
    asking.set(true);
    await askToNotify();
    props.onNext();
  };
  useKeys(() => props.focused, { enter: () => void allow() });
  return (
    <Page>
      <Head icon="bell" tint={["#ff8a7a", "#ef3d3d"]} title="Notifications" words="Get notified when a chat finishes." />
      <Button label="Allow" quiet={asking()} onPress={() => void allow()} />
      <Later label="Skip" onPress={props.onNext} />
    </Page>
  );
}

const KEYS: [command: string, does: string][] = [
  ["New Tab", "New Tab"],
  ["Search Chats…", "Search Chats"],
  ["Command Palette…", "Commands"],
  ["Split Pane Right", "Split"],
  ["Archive Chat", "Archive"],
];

/** A key each: "⇧⌘P" on a Mac, "Ctrl+Shift+P" elsewhere. */
const capsOf = (keys: string) => (MAC ? [...keys] : keys.split("+"));

function KeysPage(props: { focused: boolean; onNext: () => void }) {
  useKeys(() => props.focused, { enter: props.onNext });
  return (
    <Page>
      <Head icon="keyboard" tint={["#8e8e93", "#4a4a4f"]} title="Keyboard Shortcuts" />
      <View style={{ gap: SPACE.text, paddingVertical: SPACE.group }}>
        <Each of={KEYS}>
          {(k) => (
            <View style={{ gap: SPACE.text }} class="flex-row items-center">
              <View style={{ width: MAC ? 84 : 128, gap: SPACE.group }} class="flex-row justify-end">
                <Each of={capsOf(hintOf(k()[0]) ?? "")}>
                  {(c) => (
                    <View style={{ minWidth: 24, height: 24, paddingHorizontal: SPACE.near, borderRadius: RADIUS.box, borderCurve: "continuous", ...RAISED.low }} class="items-center justify-center">
                      <Text style={{ fontSize: 13, fontWeight: "500", color: INK.strong }}>{c()}</Text>
                    </View>
                  )}
                </Each>
              </View>
              <Text style={{ fontSize: 13.5, color: INK.text }}>{k()[1]}</Text>
            </View>
          )}
        </Each>
      </View>
      <Button label="Done" onPress={props.onNext} />
    </Page>
  );
}
