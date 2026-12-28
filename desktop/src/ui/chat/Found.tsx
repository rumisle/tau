import { Text, untracked } from "nsh";
import type { Dialog } from "../../../../client/src/protocol.ts";
import { openFind } from "../../find";
import type { Link } from "../../server/link";
import { chatInfo } from "../../server/link";
import { type Found, pieces } from "../../server/search";
import * as S from "../../state";

export function Excerpt(props: { found: Pick<Found, "text" | "ranges">; color: string }) {
  return (
    <Each of={pieces(props.found.text, props.found.ranges)} key={(_, i) => `${i}`}>
      {(p) => <Text style={p().hit ? { color: props.color, fontWeight: "500" } : {}}>{p().text}</Text>}
    </Each>
  );
}

export function openFound(w: string, link: Link, d: Dialog | undefined, found?: Found, query = "") {
  const id = d?.conversation.id ?? found?.conversation;
  if (id === undefined) return;
  S.bring(w, d ? chatInfo(link, d) : { id: link.view(id), kind: "chat", title: "Chat", detail: "" }, link.name);
  if (found?.entryId !== undefined) openFind(untracked(() => S.tab(w).focus), query, found.entryId);
}
