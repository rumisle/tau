// A new tab: sending a message starts a chat in it.

import { effect, signal, Text, untracked, View } from "nsh";
import { hasCommand, hintFor, runCommand, trouble } from "tau";
import { CHAT, CONTROL, ICON, INK, QUIET, SPACE } from "tau/look";
import * as M from "tau/models";
import { Icon } from "tau/ui";
import * as S from "tau/workspace";
import * as C from "./actions";
import { DropFiles } from "./Attach";
import { Composer } from "./Composer";
import type { FileRef } from "./file";
import { home } from "./home";
import { Away, Column } from "./parts";

/** Whoever searches may be off. */
const SEARCH = () => hasCommand("search/chats");

export function Opener(props: { page: string; view: string; focused: boolean }) {
  const w = S.here();
  const view = untracked(() => props.view);
  effect(() => {
    const start = M.start();
    if (start) untracked(() => M.startsOn(view, start.model, start.level));
  });
  const size = signal({ width: CHAT.column, height: 600 });
  let begins = false;
  const send = async (text: string, files: FileRef[]) => {
    const l = home();
    // Sending again before the chat exists must not start a second one.
    if (begins || !l) return false;
    begins = true;
    const sent = await C.begin({ kind: S.NEW, key: untracked(() => props.page) }, view, l, text, files);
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
              when={trouble()}
              else={
                <If when={SEARCH()}>
                <View onPress={() => runCommand("search/chats", w)} role="button" accessibilityLabel="Search Chats" style={{ height: CONTROL.medium.height, paddingLeft: SPACE.text - 2, paddingRight: SPACE.text, gap: SPACE.near, borderRadius: CONTROL.medium.height / 2 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="flex-row items-center">
                  <Icon name="search" size={ICON.more} color={INK.quiet} />
                  <Text style={{ fontSize: 12.5, color: INK.quiet }}>Search Chats</Text>
                  <Text style={{ fontSize: 12, color: INK.faint }}>{hintFor("search/chats") ?? ""}</Text>
                </View>
                </If>
              }
            >
              {(words) => <Away words={words()} size={12.5} />}
            </If>
          </View>
        </Column>
      </View>
    </DropFiles>
  );
}
