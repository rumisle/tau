// Every command by its name, and whatever else extensions list.

import { keymap, untracked } from "nsh";
import { all, closePopup, listed, listings } from "tau";
import { match } from "tau/match";
import { type Entry, Menu } from "tau/menu";

type Item = Extract<Entry, { kind: "item" }>;
const FOUND = 8;

export function Palette(props: { w: string }) {
  const { w } = untracked(() => props);
  const every = listed(w).filter((c) => c.title !== "Command Palette…");
  const command = (c: (typeof every)[number]): Item => ({
    kind: "item",
    label: c.title,
    shortcut: c.keys && keymap.label(c.keys),
    more: c.more,
    run: () => c.run(w),
  });
  /** What extensions list besides, such as the tabs. */
  const more = () => all(listings).map((l) => ({
    label: l.label,
    items: (l.items(w) ?? []).map((x): Item => ({ kind: "item", label: x.title, checked: x.checked, ...(x.detail ? { tab: { icon: x.icon ?? "layers", panes: x.panes ?? 1, detail: x.detail, detailIcon: "server" as const } } : { icon: x.icon }), run: () => x.run(w) })),
  }));
  /** Commands found by other words are listed after those found by name. */
  const byOther = (item: Item, query: string) => {
    const finds = every.find((c) => c.title === item.label)?.finds;
    const m = finds && query.trim().length > 2 && match(finds, query);
    return m && m.hit ? { score: m.score - 1500, hit: null } : null;
  };
  const search = (query: string): Entry[] => {
    if (!query.trim()) {
      return every.filter((c) => !c.quiet).map(command);
    }
    const groups = [
      { label: "Commands", items: every.map(command) },
      ...more(),
    ]
      .map((g) => {
        const found = g.items
          .map((item, i) => ({ item, i, m: match(item.label, query) ?? byOther(item, query) }))
          .filter((x) => x.m !== null)
          .sort((a, b) => b.m!.score - a.m!.score || a.i - b.i)
          .slice(0, FOUND);
        return { label: g.label, found, best: found[0]?.m!.score ?? -Infinity };
      })
      .filter((g) => g.found.length)
      .sort((a, b) => b.best - a.best);
    return groups.flatMap((g): Entry[] => [{ kind: "section", label: g.label }, ...g.found.map((x) => ({ ...x.item, hit: x.m!.hit }))]);
  };
  return (
    <Menu
      entries={search}
      footer={[{ label: "Action", keys: "↩" }]}
      placeholder="Search commands and tabs"
      hint="No results"
      width={328}
      onClose={closePopup}
    />
  );
}
