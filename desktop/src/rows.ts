// Splits a transcript into list rows, so that only what is on screen is drawn. Rows that have not changed stay the same
// object.

import { answerOf, type Compaction, isWork, isWorking, type Item, type Post, type Step, type Turn, type Work } from "./transcript";

interface Base {
  id: string;
  /** The item it belongs to. */
  of: string;
  first: boolean;
}
export type Row = Base &
  (
    | { kind: "post"; post: Post; follows: boolean }
    | { kind: "compaction"; compaction: Compaction }
    /** A message from the user, or a notice. */
    | { kind: "opener"; turn: Turn }
    | { kind: "run"; steps: Work[]; going: boolean; retry?: string }
    /** Something that is not grouped, such as text. `foot`: the turn it ends. */
    | { kind: "own"; step: Step; foot?: Turn }
    /** A turn that ended without an answer. */
    | { kind: "end"; turn: Turn }
  );
export type RowOf<K extends Row["kind"]> = Extract<Row, { kind: K }>;

const GROUP = 5 * 60_000;

function rowsOfTurn(turn: Turn): Row[] {
  const rows: Row[] = [];
  const add = (id: string, row: object) => rows.push({ id: rows.length ? `${turn.id}/${id}` : turn.id, of: turn.id, first: !rows.length, ...row } as Row);
  if (turn.user || turn.notice) add("", { kind: "opener", turn });
  const answer = answerOf(turn);
  const waits = isWorking(turn) && !answer?.streaming;
  let n = 0;
  let run: Work[] = [];
  const close = (last: boolean) => {
    if (run.length || (last && waits)) {
      const retry = last && turn.retry ? `${turn.retry.reason}, asking again (${turn.retry.attempt})` : undefined;
      add(`run:${n++}`, { kind: "run", steps: run, going: last && isWorking(turn), ...(retry ? { retry } : {}) });
    }
    run = [];
  };
  for (const s of turn.steps) {
    if (isWork(s)) {
      run.push(s);
      continue;
    }
    close(false);
    add(`${s.kind}:${n++}`, { kind: "own", step: s, ...(answer?.id === s.id ? { foot: turn } : {}) });
  }
  close(true);
  if (turn.failure || (turn.ended && !turn.ended.none && !answer)) add("end", { kind: "end", turn });
  return rows;
}

const same = (a: unknown, b: unknown) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]));
const alike = (a: Row, b: Row) => {
  const keys = Object.keys(a) as (keyof Row)[];
  return keys.length === Object.keys(b).length && keys.every((k) => same(a[k], b[k]));
};

export function rower() {
  let was = new Map<Item, Row[]>();
  let byId = new Map<string, Row>();
  return (items: readonly Item[]): Row[] => {
    const now = new Map<Item, Row[]>();
    items.forEach((item, i) => {
      if (item.kind === "turn") return now.set(item, was.get(item) ?? rowsOfTurn(item).map((r) => keep(r)));
      const before = items[i - 1];
      const row = { id: item.id, of: item.id, first: true };
      now.set(item, [
        keep(
          item.kind === "post"
            ? { ...row, kind: "post", post: item, follows: before?.kind === "post" && before.from?.chat === item.from?.chat && item.at - before.at < GROUP }
            : { ...row, kind: "compaction", compaction: item },
        ),
      ]);
    });
    const all = [...now.values()].flat();
    was = now;
    byId = new Map(all.map((r) => [r.id, r]));
    return all;
  };
  function keep(row: Row): Row {
    const old = byId.get(row.id);
    return old && alike(old, row) ? old : row;
  }
}

export function rowOfStep(rows: readonly Row[], of: string, step: string): number {
  const at = rows.findIndex((r) => r.of === of && ((r.kind === "own" && r.step.id === step) || (r.kind === "run" && r.steps.some((s) => s.id === step))));
  return at >= 0 ? at : rows.findIndex((r) => r.of === of);
}
