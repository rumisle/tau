// A new tab: sending a message starts a chat in it.

import { effect, signal, Text, untracked, View } from "nsh";
import * as C from "../../chat";
import { hintOf, openPopup } from "../../commands";
import type { FileRef } from "../../files";
import { CHAT, CONTROL, ICON, INK, QUIET, SPACE } from "../../look";
import * as M from "../../models";
import { linkNamed, statusWords } from "../../server/link";
import * as S from "../../state";
import { Icon } from "../Icon";
import { DropFiles } from "./Attach";
import { Composer } from "./Composer";
import { Away, Column } from "./parts";

export function Opener(props: { pane: string; view: string; focused: boolean }) {
  const w = S.here();
  const view = untracked(() => props.view);
  const host = S.workspace().views[view]?.host ?? S.session(w).host;
  const link = () => linkNamed(host);
  effect(() => {
    const start = link()?.runs.start();
    if (start) untracked(() => M.startsOn(view, start.model, start.level));
  });
  const size = signal({ width: CHAT.column, height: 600 });
  let begins = false;
  const send = async (text: string, files: FileRef[]) => {
    const l = link();
    // Sending again before the chat exists must not start a second one.
    if (begins || !l) return false;
    begins = true;
    const sent = await C.begin(view, l, text, files);
    begins = false;
    return sent;
  };
  return (
    <DropFiles view={view}>
      <View class="flex-1" onLayout={(e) => size.set(e.bounds.size)}>
        <View style={{ height: Math.max(14, size().height * 0.34) }} />
        <Column pane={size().width}>
          <Composer view={view} focused={props.focused} onSend={() => {}} page={{ placeholder: "Ask anything", send }} />
          <View style={{ height: 44 }} class="flex-row items-center justify-center">
            <If
              when={statusWords(host)}
              else={
                <View onPress={() => openPopup(w, "chats")} role="button" accessibilityLabel="Search Chats" style={{ height: CONTROL.medium.height, paddingLeft: SPACE.text - 2, paddingRight: SPACE.text, gap: SPACE.near, borderRadius: CONTROL.medium.height / 2 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="flex-row items-center">
                  <Icon name="search" size={ICON.more} color={INK.quiet} />
                  <Text style={{ fontSize: 12.5, color: INK.quiet }}>Search Chats</Text>
                  <Text style={{ fontSize: 12, color: INK.faint }}>{hintOf("Search Chats…") ?? ""}</Text>
                </View>
              }
            >
              {(words) => <Away words={words()} name={host} size={12.5} />}
            </If>
          </View>
        </Column>
      </View>
    </DropFiles>
  );
}
