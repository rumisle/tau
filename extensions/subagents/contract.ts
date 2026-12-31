import { method, value } from "tau";

/** How many levels of subagents a chat may have below it. */
export const depth = value<number>("subagents.depth");
export const setDepth = method<number>("subagents.setDepth");
export const DEEPEST = 5;
