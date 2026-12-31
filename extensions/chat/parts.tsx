// Shared parts of a chat's page.

import { Text, View, type JSX } from "nsh";
import { openSettings, server } from "tau";
import { CHAT, INK } from "tau/look";

export function Column(props: { pane: number; children: JSX.Element }) {
  return (
    <View style={{ paddingHorizontal: Math.max(CHAT.pad.least, Math.min(CHAT.pad.most, props.pane * 0.05)), pointerEvents: "box-none" }} class="items-center">
      <View style={{ width: "100%", maxWidth: CHAT.column, pointerEvents: "box-none" }}>{props.children}</View>
    </View>
  );
}

export function Away(props: { words: string; size: number }) {
  return (
    <Text style={{ numberOfLines: 1, fontSize: props.size, color: INK.quiet }}>
      {props.words}
      <If when={server()?.status() === "refused"}>
        {"  "}
        <Text style={{ color: INK.accent }} onPress={() => openSettings("server")}>Change Token…</Text>
      </If>
    </Text>
  );
}
