import { signal, Text, untracked, View } from "nsh";
import { INK, SPACE } from "../../look";
import { failed } from "../../notice";
import { chatInfo, type Link, titleOf } from "../../server/link";
import { errorText } from "../../server/words";
import { go, titled } from "../../settings";
import * as S from "../../state";
import { clock } from "../../transcript";
import { Actions, Empty, Group, Press, Row, sure, Value } from "./parts";

interface Timer {
  id: number;
  conversationId: number;
  title: string;
  schedule: string;
  state: "active" | "paused" | "ended" | "cancelled";
  nextAt?: number;
  fires: number;
  lastAt?: number;
  endedAt?: number;
}
interface Detail extends Timer {
  prompt: string;
  recent: { at: number; dropped?: boolean; missed?: boolean; quiet?: boolean; status?: "waiting" | "running" | "answered" | "unanswered" }[];
}

export const openChat = (link: Link, id: number) => {
  const d = link.dialog(id);
  if (d) S.bringToFront(chatInfo(link, d), link.name);
};
const chatName = (link: Link, id: number) => {
  const d = link.watched(id);
  return d ? titleOf(d) : "Chat";
};

export function Timers(props: { link: Link; timer?: string }) {
  const { link, timer } = untracked(() => ({ link: props.link, timer: props.timer }));
  return timer === undefined ? <All link={link} /> : <One link={link} id={Number(timer)} />;
}

function All(props: { link: Link }) {
  const link = untracked(() => props.link);
  const timers = signal<Timer[] | null>(null);
  const wrong = signal("");
  void link
    .tell<{ timers: Timer[] }>("timers.list")
    .then((r) => timers.set(r.timers))
    .catch((e: Error) => wrong.set(errorText(e.message)));
  const groups = () => {
    const of = (...states: Timer["state"][]) => (timers() ?? []).filter((t) => states.includes(t.state));
    return [
      { title: "Active", timers: of("active").sort((a, b) => (a.nextAt ?? 0) - (b.nextAt ?? 0)) },
      { title: "Paused", timers: of("paused") },
      { title: "Ended", timers: of("ended", "cancelled").sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)) },
    ].filter((g) => g.timers.length);
  };
  return (
    <If when={groups().length} else={<Empty>{wrong() || (timers() ? "No timers. Ask a chat to set one." : "Loading…")}</Empty>}>
      <Each of={groups()} key={(g) => g.title}>
        {(g) => (
          <Group title={g().title}>
            <Each of={g().timers} key={(t) => t.id}>
              {(t) => (
                <Row label={t().title} detail={`${t().schedule}, ${chatName(link, t().conversationId)}`} more onPress={() => go("timers", `${t().id}`)}>
                  <Value>{t().state === "active" && t().nextAt ? clock(t().nextAt!) : t().state === "cancelled" ? "Cancelled" : t().endedAt ? clock(t().endedAt!) : ""}</Value>
                </Row>
              )}
            </Each>
          </Group>
        )}
      </Each>
    </If>
  );
}

const STATUS = { waiting: "Waiting", running: "Working", answered: "Answered", unanswered: "No answer" };

function One(props: { link: Link; id: number }) {
  const { link, id } = untracked(() => ({ link: props.link, id: props.id }));
  const timer = signal<Detail | null>(null);
  const wrong = signal("");
  const load = () =>
    void link
      .tell<{ timer: Detail }>("timer.get", { id })
      .then((r) => {
        timer.set(r.timer);
        titled(`${id}`, r.timer.title);
      })
      .catch((e: Error) => wrong.set(errorText(e.message)));
  load();
  /** Set if the server is in another time zone. */
  const elsewhere = () => {
    const zone = link.runs.settings()?.timeZone ?? link.runs.settings()?.systemTimeZone;
    return zone && zone !== new Intl.DateTimeFormat().resolvedOptions().timeZone ? zone.split("/").pop()!.replace(/_/g, " ") : undefined;
  };
  const act = (what: "run" | "pause" | "resume" | "cancel") => void link.tell(`timer.${what}`, { id }).then(load, failed(`Couldn't ${what} the timer`));
  return (
    <If when={timer()} else={<Empty>{wrong() || "Loading…"}</Empty>}>
      {(t) => (
        <>
          <Group>
            <Row label="Schedule" detail={elsewhere() ? `Set in ${elsewhere()} time` : undefined}>
              <Value>{t().schedule}</Value>
            </Row>
            <Row label={t().state === "active" ? "Next" : "State"}>
              <Value>{t().state === "active" ? (t().nextAt ? clock(t().nextAt!) : "") : { paused: "Paused", ended: "Ended", cancelled: "Cancelled" }[t().state as "paused"]}</Value>
            </Row>
            <Row label="Chat" more onPress={() => openChat(link, t().conversationId)}>
              <Value>{chatName(link, t().conversationId)}</Value>
            </Row>
          </Group>
          <Group title="Prompt" note={t().state === "active" || t().state === "paused" ? "To change it, ask the chat." : undefined}>
            <View style={{ padding: SPACE.row }} selectable>
              <Text style={{ fontSize: 13, lineHeight: 18, color: INK.text }}>{t().prompt}</Text>
            </View>
          </Group>
          <If when={t().state === "active" || t().state === "paused"}>
            <Actions>
              <Press label="Cancel Timer…" bad onPress={() => sure("Cancel this timer?", "It won't fire again.", "Cancel Timer", () => act("cancel"), "Keep")} />
              <Press label="Run Now" onPress={() => act("run")} />
              <Press label={t().state === "paused" ? "Resume" : "Pause"} onPress={() => act(t().state === "paused" ? "resume" : "pause")} />
            </Actions>
          </If>
          <If when={t().recent.length}>
            <Group title="Recent">
              <Each of={t().recent}>
                {(f) => (
                  <Row label={clock(f().at)}>
                    <Value>{f().missed ? "Missed" : f().dropped ? "Skipped" : f().status ? STATUS[f().status!] : f().quiet ? "Quiet" : ""}</Value>
                  </Row>
                )}
              </Each>
            </Group>
          </If>
        </>
      )}
    </If>
  );
}
