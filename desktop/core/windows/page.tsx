// Pages: what a pane can show. An extension brings a kind of them, and every way to arrange panes shows them all.

import { effect, ErrorBoundary, type JSX, Text, untracked, View } from "nsh";
import type { MenuItem } from "nsh/desktop";
import { INK } from "../ui/look";
import type { IconName } from "../ui/Icon";
import { slot } from "../contract";
import { all, fail, inside } from "../extensions/extension";
import { type SetupStep, Step, stepNow } from "./setup";
import { NEW, type Page, retitle, workspace } from "./state";

/** Each is asked about a page of its kind by the page's key. */
export interface PageKind {
  /** The `kind` of its pages, for good: layouts are kept with it. The page of a new tab has the kind "new". */
  kind: string;
  /** Undefined while it is not known: then what it was last is shown. */
  title: (key: string) => string | undefined;
  icon: (key: string) => IconName;
  /** A quiet word after the title, such as "subagent". */
  what?: (key: string) => string | undefined;
  /** What its tab's dots say. `marked`: the user marked it, so that shows even while its tab is in front. */
  state?: (key: string) => { working: boolean; unread: boolean; marked?: boolean };
  /** Gives it another name, where that is the page's own and not only its tab's. */
  rename?: (key: string, title: string) => void;
  /** What else can be done with it, for the menu of its tab, or of the pane it is in. */
  menu?: (key: string, w: string, pane?: string) => MenuItem[];
  /** Stands beside its title in the pane's header. */
  Doing?: (props: { page: string }) => JSX.Element;
  /** It goes on while another tab is shown, for one that would start over: a web page. */
  stays?: true;
  /** Whether it would look the same when its tab is shown again. The last few such pages are kept as they are, out of sight, so
   * that going back to them is at once. */
  rests?: (key: string) => boolean;
  /** The page itself. `focused`: it is the one in its tab that the keyboard goes to. `shown`: its tab is. */
  Draw: (props: { page: string; pane: string; focused: boolean; shown: boolean }) => JSX.Element;
}
export const pages = slot<PageKind>("tau.pages");

const kindOf = (page: Page | undefined) => all(pages).find((k) => k.kind === page?.kind);
export const iconOf = (page: Page | undefined): IconName => (page && kindOf(page)?.icon(page.key)) ?? (page?.kind === NEW ? "newTab" : "layers");
export const whatOf = (page: Page | undefined): string => (page && kindOf(page)?.what?.(page.key)) ?? "";
export const staysOf = (page: Page | undefined) => !!page && !!kindOf(page)?.stays;
export const restsOf = (page: Page | undefined) => !!page && !!kindOf(page)?.rests?.(page.key);
export const stateOf = (page: Page | undefined): { working: boolean; unread: boolean; marked?: boolean } => (page && kindOf(page)?.state?.(page.key)) ?? { working: false, unread: false };
export const menuOf = (page: Page | undefined, w: string, pane?: string): MenuItem[] => (page && kindOf(page)?.menu?.(page.key, w, pane)) ?? [];
/** How to rename the page itself, if that is possible. */
export const renamerOf = (page: Page | undefined) => {
  const rename = page && kindOf(page)?.rename;
  return rename && ((title: string) => rename(page.key, title));
};

export const Doing = (props: { page: Page | undefined }) => {
  const its = () => {
    const kind = kindOf(props.page);
    return props.page && kind?.Doing ? [{ page: props.page.key, kind }] : [];
  };
  return <Each of={its()} key={(x) => `${x.kind.kind}:${x.page}`}>{(x) => untracked(() => x().kind.Doing!({ page: x().page }))}</Each>;
};

/** A page, or what is left to set up, in place of a new tab's. */
export function PageView(props: { page: Page; pane: string; focused: boolean; shown?: boolean }) {
  const step = () => (props.page.kind === NEW ? stepNow() : undefined);
  return (
    <If when={step()} else={<Drawn page={props.page} pane={props.pane} focused={props.focused} shown={props.shown ?? true} />}>
      {(s) => <If when={s() !== "wait"}><Step step={s() as SetupStep} focused={props.focused} /></If>}
    </If>
  );
}
/** Drawn by the extension that has its kind. Without one, or if it fails, the pane says so and stays. */
function Drawn(props: { page: Page; pane: string; focused: boolean; shown: boolean }) {
  /** Another object for a new version of the extension, which draws anew. */
  const its = () => inside(pages).find((x) => x.thing.kind === props.page.kind);
  return (
    <Each of={[its()]} key={(x) => x}>
      {(now) => {
        const x = untracked(now);
        if (!x) return <If when={props.page.kind !== NEW}><Without words={`${props.page.title ?? "This page"} needs an extension that isn't on.`} /></If>;
        return (
          <Each of={[props.page.key]} key={(key) => key}>
            {(key) => (
              <ErrorBoundary fallback={(e: unknown) => (fail(x.from, e), <Without words="This page can't be shown." />)}>
                {untracked(() => x.thing.Draw({
                  page: untracked(key),
                  get pane() { return props.pane; },
                  get focused() { return props.focused; },
                  get shown() { return props.shown; },
                }))}
              </ErrorBoundary>
            )}
          </Each>
        );
      }}
    </Each>
  );
}
const Without = (props: { words: string }) => (
  <View class="flex-1 items-center justify-center" style={{ padding: 20 }}>
    <Text style={{ textAlign: "center", fontSize: 13, color: INK.quiet }}>{props.words}</Text>
  </View>
);

/** Keeps the titles in the workspace current, for tabs whose page nobody draws now, and for the next launch. */
export const followTitles = () =>
  effect(() => {
    const titles = new Map(workspace().sessions.flatMap((s) => s.tabs.flatMap((t) => Object.values(t.pages))).map((p) => [`${p.kind}:${p.key}`, kindOf(p)?.title(p.key)]));
    untracked(() => retitle((p) => titles.get(`${p.kind}:${p.key}`)));
  });
