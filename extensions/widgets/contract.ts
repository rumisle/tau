import { method, type Page, value } from "tau";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type State = { [key: string]: Json };

export interface Widget {
  id: string;
  name: string;
  /** The chat it was made in, which hears what it sends. */
  chat: number;
  /** When each version was written, the first first. */
  versions: number[];
}
export const widgets = value<Widget[]>("widgets.all");
/** What is kept of one across its versions, and shared by all who have it open. `revision` counts its changes. */
export const state = value<{ value: State; revision: number }, string>("widgets.state");
/** The page as the agent wrote it. */
export const source = method<{ id: string; version: number }, string>("widgets.source");
/** Changes the state by a JSON Merge Patch (RFC 7386): keys it does not name stay, and `null` takes one away. Returns the
 * revision that has it. */
export const change = method<{ id: string; patch: State }, number>("widgets.change");
/** Says something in its chat, as the user. `once`: the same again is the same message. */
export const send = method<{ id: string; version: number; value: Json; once: string }>("widgets.send");
/** What went wrong in a page, for the agent to read. */
export const report = method<{ id: string; version: number; error: string }>("widgets.report");

/** What the tool gives besides its words. */
export interface Made {
  widget: string;
  version: number;
}
export const widgetPage = (id: string): Page => ({ kind: "widget", key: id });
