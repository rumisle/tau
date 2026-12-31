// The core's own pages of settings: which shell fills the window, and the extensions.

import { type JSX, signal, Text, untracked, View } from "nsh";
import { INK, RULE, SPACE } from "../ui/look";
import { PICTURE_RING } from "../ui/Sketch";
import { aside, first, held, release } from "../extensions/delivered";
import { all, comesWith, type Extension, extensions, failureOf, isOn, turn, undone } from "../extensions/extension";
import { failed, say } from "../ui/notice";
import { Badge, lively, Value, Words } from "../ui/parts";
import { Connect } from "../server/connect";
import { settingsGroups, STATUS } from "./settings";
import { Group, Press, Row, Rule, Toggle } from "../ui/controls";
import { askToRemove, change, isSafe, server } from "../server/server";
import { chooseShell } from "../windows/window";

/** Groups with one title are one, whoever they are from. */
function Groups(props: { page: "general" | "server" }) {
  const parts = () => all(settingsGroups).filter((g) => g.page === props.page).sort((a, b) => a.order - b.order);
  const titles = () => [...new Set(parts().map((g) => g.title))];
  return (
    <Each of={titles()} key={(t) => t}>
      {(title) => {
        const mine = () => parts().filter((g) => g.title === title());
        const beside = () => mine().filter((g) => g.beside);
        return (
          <Group title={title()} words={mine().find((g) => g.words)?.words}>
            <If when={beside().length}>
              <View style={{ paddingHorizontal: SPACE.row - PICTURE_RING, paddingTop: SPACE.row, paddingBottom: SPACE.row }} class="flex-row">
                <Each of={beside()}>
                  {(g, i) => (
                    <>
                      <If when={i() > 0}>
                        <View class="flex-1 items-center">
                          <View style={{ flex: 1, width: RULE.width, backgroundColor: RULE.color }} />
                        </View>
                      </If>
                      <View>
                        <Text style={{ paddingLeft: PICTURE_RING, paddingBottom: SPACE.near, fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: INK.soft }}>{g().beside}</Text>
                        {untracked(g).Draw()}
                      </View>
                    </>
                  )}
                </Each>
              </View>
            </If>
            <Each of={mine().filter((g) => !g.beside)}>{(g) => untracked(g).Draw()}</Each>
          </Group>
        );
      }}
    </Each>
  );
}

export const GeneralPage = () => <Groups page="general" />;

export const ServerPage = () => (
  <If when={server()} else={<Connect />}>
    <OneServer />
  </If>
);
function OneServer() {
  const s = () => server()!;
  const wrong = signal("");
  const enter = async (token: string) => {
    if (!token) return;
    wrong.set("Connecting…");
    wrong.set((await change({ token })) ?? "");
  };
  return (
    <>
      <Group note={isSafe(s().id) ? undefined : "Your own extensions can't come from here without https."}>
        <Row strong label={s().name()} detail={STATUS[s().status()]} bad={s().status() === "refused"} lead={<Badge round icon="server" size={32} tint={s().status() === "online" ? lively() : ["#a9aeb5", "#7d838b"]} />}>
          <Press bad label="Remove…" onPress={() => void askToRemove()} />
        </Row>
        <Row label="Name">
          <Words label="Name" value={s().name()} onSet={(label) => void change({ label })} />
        </Row>
        <Row label="Address">
          <Value>{s().id.replace(/^https?:\/\//, "")}</Value>
        </Row>
        <Row label="Token" detail={wrong() || undefined}>
          <Words label="Token" value="" masked placeholder={s().status() === "refused" ? "New token" : "Change"} onSet={(to) => void enter(to)} />
        </Row>
      </Group>
      <If when={s().client()}><Groups page="server" /></If>
    </>
  );
}

export function ExtensionsPage() {
  // By name, as they start in another order each time.
  const yours = () => extensions().filter((x) => x.hash).sort((a, b) => a.title.localeCompare(b.title));
  /** Those of which not even one version works. */
  const missing = () => Object.keys(undone()).filter((id) => !yours().some((x) => x.id === id) && !aside().some((x) => x.id === id));
  return (
    <>
      <If when={held()}>
        <Group>
          <Row label="Your own extensions are off" detail="tau was stopped while it started them. One of them may hang.">
            <Press label="Start Them" onPress={release} />
          </Row>
        </Group>
      </If>
      <If when={yours().length || missing().length || aside().length}>
        <Group title="Yours">
          <Each of={yours()} key={(x) => x.id}>{(x) => <One x={x()} undone={undone()[x().id]} />}</Each>
          <Each of={aside()} key={(x) => x.id}>
            {(x) => (
              <Line title={x().title} about="Your own version is off. The one that comes with tau runs in its place.">
                <Toggle on={false} label={x().title} onChange={() => turn(x().id, true)} />
              </Line>
            )}
          </Each>
          <Each of={missing()} key={(id) => id}>{(id) => (
              <Row label={id().split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")} detail={`It never worked: ${undone()[id()]}`} bad>
                <Press label="Remove" onPress={() => undo(id())} />
              </Row>
            )}</Each>
        </Group>
      </If>
      <Group title={yours().length ? "Built In" : undefined}>
        <Each of={extensions().filter((x) => !x.hash)} key={(x) => x.id}>{(x) => <One x={x()} />}</Each>
      </Group>
    </>
  );
}

const undo = (id: string) =>
  void server()?.client()?.request<{ applied: { state: string }[] }>("extensions.undo", { id }).then(({ applied }) => say(applied.some((x) => x.state === "removed") ? "It was removed" : applied.length ? "The last change was undone" : "What was written but not used is gone"), failed("Couldn't undo it"));

function Line(props: { title: string; about: string; more?: JSX.Element; children: JSX.Element }) {
  return (
    <View>
      <Rule />
      <View style={{ paddingHorizontal: SPACE.row, paddingVertical: SPACE.part, gap: SPACE.near }}>
        <View class="flex-row items-center" style={{ gap: SPACE.text }}>
          <View class="flex-1" style={{ gap: SPACE.line }}>
            <Text style={{ fontSize: 13, lineHeight: 17, color: INK.text }}>{props.title}</Text>
            <Text style={{ fontSize: 11, lineHeight: 15, color: INK.quiet }}>{props.about}</Text>
            {props.more}
          </View>
          {props.children}
        </View>
      </View>
    </View>
  );
}

function One(props: { x: Extension; undone?: string }) {
  const x = () => props.x;
  /** The user's own version of one that comes with the app. */
  const instead = () => !!x().hash && comesWith(x().id);
  return (
    <Line
      title={x().title}
      about={instead() ? `Your changed version. ${x().about}` : x().about}
      more={
        <>
            <If when={failureOf(x().id) !== props.undone && failureOf(x().id)}>{(why) => <Text style={{ fontSize: 11, lineHeight: 15, color: INK.bad }}>{isOn(x().id) ? `Not working: ${why()}` : why()}</Text>}</If>
            <If when={props.undone}>{(why) => <Text style={{ fontSize: 11, lineHeight: 15, color: INK.warm }}>{`The last change was undone: ${why()}`}</Text>}</If>
        </>
      }
    >
      <If when={x().hash}>
        <Press label={first().includes(x().id) && !instead() ? "Remove" : "Undo Last Change"} onPress={() => undo(x().id)} />
      </If>
      <If when={x().shell} else={<If when={!x().always || instead()}><Toggle on={isOn(x().id)} label={x().title} onChange={(on) => turn(x().id, on)} /></If>}>
        <If when={isOn(x().id)} else={<Press label="Use" onPress={() => chooseShell(x().id)} />}>
          <If when={instead()} else={<Text style={{ fontSize: 13, color: INK.quiet }}>In use</Text>}>
            <Toggle on label={x().title} onChange={() => turn(x().id, false)} />
          </If>
        </If>
      </If>
    </Line>
  );
}
