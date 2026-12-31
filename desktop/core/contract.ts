// What extensions share: names with types. Nothing runs here, so a contract can be read on the server too, and two copies
// of one are the same contract.

import type { JSX } from "nsh";

/** A place where extensions put things of one kind, any number of them. */
export interface Slot<T> {
  readonly slot: string;
  /** Only for the types. */
  readonly holds?: (thing: T) => T;
}
export const slot = <T>(name: string): Slot<T> => ({ slot: name });

/** A way to draw a component. `BuiltIn` is how it is drawn otherwise, and takes props to use in place of those given:
 * `<props.BuiltIn ink="#fff" />`. */
export type Way<P> = (props: P & { BuiltIn: (instead: Partial<P>) => JSX.Element }) => JSX.Element;
/** A component that one other extension can draw otherwise. It is named after the extension it belongs to: `chat.bubble`
 * is chat's. */
export type Part<P> = ((props: P) => JSX.Element) & { readonly part: string };

let draw: (name: string, props: object) => JSX.Element;
export const drawsWith = (f: typeof draw) => void (draw = f);
export const part = <P extends object>(name: string): Part<P> => Object.assign((props: P) => draw(name, props), { part: name });

/** A value one extension provides and others read, named after the one it belongs to: `chat.answer` is chat's. With a
 * `K` there is one for each key, such as the state of each widget. */
export interface Value<T, K = void> {
  readonly value: string;
  readonly holds?: (key: K) => T;
}
export const value = <T, K extends string | void = void>(name: string): Value<T, K> => ({ value: name });
/** What `read` and `provide` have besides the value: its key, if it has any. */
export type Key<K> = K extends string ? [key: K] : [];

/** What the desktop half of an extension asks of its server half, named after it: `shopping.remove`. */
export interface Method<A, R> {
  readonly method: string;
  readonly holds?: (args: A) => R;
}
export const method = <A = void, R = void>(name: string): Method<A, R> => ({ method: name });

/** Something a pane shows: a chat, or whatever else an extension has pages of (page.tsx). */
export interface Page {
  /** Which extension's kind of page: "chat". */
  kind: string;
  /** Which one of that kind, for good. */
  key: string;
  /** What it was called last, for when nobody can say. */
  title?: string;
}
