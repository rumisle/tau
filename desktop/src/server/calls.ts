// What a tool call's row and card say, in words.

import { aboutOf, outputOf, textOf } from "./words";

type Json = Record<string, any>;

export interface Call {
  /** Instead of the tool's name. */
  name?: string;
  about: string;
  /** After `about`, quieter: when a timer fires. */
  note?: string;
  output?: string;
  /** Prose for the card, instead of the output. */
  prose?: string;
  diff?: true;
}

export function callOf(tool: string, args: Json, result?: Json): Call {
  const output = outputOf(tool, args, result);
  const done = result && !result.isError;
  switch (tool) {
    case "edit":
      return { about: aboutOf(tool, args), output, ...(done ? { diff: true } : {}) };
    case "memory":
      return memory(args, output, !!done);
    case "timer":
      return timer(args, output, done ? result.details?.timer : undefined, !!result?.isError);
    case "channel": {
      const name = { join: "Join Channel", leave: "Leave Channel", say: "Post" }[String(args.action)];
      return { name, about: String(args.channel ?? ""), ...(args.action === "say" && !result?.isError ? { prose: args.text } : { output }) };
    }
    case "subagent": {
      const name = { stop: "Stop Subagent", status: "Check Subagents", send: "Change Subagent" }[String(args.action)];
      return { name, about: String(args.name ?? ""), output };
    }
    case "history_search":
      return { about: args.query ? String(args.query) : "", output: done ? (hits(textOf(result.content)) ?? output) : output };
    case "history_read":
      return { about: "", output, ...(done ? past(textOf(result.content)) : {}) };
    default:
      return { about: aboutOf(tool, args), output };
  }
}

const file = (path: unknown) => String(path ?? "").replace(/^\//, "");
const lines = (sign: string, text: unknown) => String(text ?? "").replace(/\n$/, "").split("\n").map((l) => sign + l);

function memory(args: Json, output: string | undefined, done: boolean): Call {
  const about = file(args.path);
  switch (args.command) {
    case "view":
      return { name: "Read Memory", about: about || "all files", output: done ? seen(output ?? "") : output };
    case "create":
      return { name: "Write Memory", about, output: done ? args.file_text : output };
    case "str_replace":
      return { name: "Edit Memory", about, ...(done ? { diff: true, output: [...lines("- ", args.old_str), ...lines("+ ", args.new_str)].join("\n") } : { output }) };
    case "insert":
      return { name: "Edit Memory", about, ...(done ? { diff: true, output: lines("+ ", args.insert_text).join("\n") } : { output }) };
    case "delete":
      return { name: "Delete Memory", about, output: done ? undefined : output };
    case "rename":
      return { name: "Rename Memory", about: `${file(args.old_path)} → ${file(args.new_path)}`, output: done ? undefined : output };
    default:
      return { about, output };
  }
}

/** A file without its line numbers, or the list of files without their sizes and versions. */
const seen = (text: string) =>
  text
    .split("\n")
    .slice(1)
    .map((l) => l.replace(/^ *\d+\t/, "").replace(/^[\d.]+[KMG]?\t\d+\t\/(\S+)\t?(.*)$/, (_, path, about) => (about ? `${path}: ${about}` : path)))
    .join("\n")
    .trim() || undefined;

const TIMER: Record<string, string> = { set: "Set Timer", update: "Change Timer", cancel: "Cancel Timer", pause: "Pause Timer", resume: "Resume Timer", run: "Run Timer", list: "List Timers" };

function timer(args: Json, output: string | undefined, made: Json | undefined, failed: boolean): Call {
  if (args.action === "quiet") return { about: "Nothing to tell", note: "no notification", output: failed ? output : undefined };
  const name = TIMER[args.action];
  const about = String(made?.title ?? args.title ?? (args.id ? `Timer ${args.id}` : ""));
  if (failed || args.action === "list") return { name, about, output };
  const told = args.action === "set" || Object.keys(args).some((k) => !["action", "id", "title", "prompt"].includes(k));
  return { name, about, note: made && told ? when(made) : undefined, prose: args.prompt };
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The date is written out: a timer is read about long after it was set. */
function when(made: Json): string {
  const at = made.rule?.kind === "once" ? new Date(made.rule.at) : undefined;
  if (!at) return String(made.schedule ?? "");
  return `${DAYS[at.getDay()]} ${MONTHS[at.getMonth()]} ${at.getDate()} at ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}, once`;
}

function hits(text: string): string | undefined {
  try {
    const found = JSON.parse(text).hits as Json[];
    return found.map((h) => `${h.chat?.title ?? "A chat"}\n${String(h.text ?? "").replace(/[«»]/g, "").trim()}`).join("\n\n") || "No results";
  } catch {}
}

function past(text: string): Partial<Call> {
  try {
    const { chat, entries } = JSON.parse(text) as { chat: Json; entries: Json[] };
    const said: Record<string, string> = { user: "User", assistant: "Agent", reasoning: "Thought", tool_call: "Tool", tool_output: "Output" };
    return { about: String(chat.title ?? ""), output: entries.flatMap((e) => (e.parts as Json[]).map((p) => `${said[p.kind] ?? p.kind}: ${String(p.text ?? "").trim()}`)).join("\n\n") };
  } catch {
    return {};
  }
}
