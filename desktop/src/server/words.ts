// Turns the server's entries into words, by the same rules as the web and iOS apps.

import type { FileRef } from "../files";
import { plainMath } from "../formulas";

type Json = Record<string, any>;

export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

const ATTACHMENT = /^<(image|file) name="([^"]*)" type="([^"]*)" bytes="(\d+)"(?: width="(\d+)" height="(\d+)")?/;
const KEPT = /\/([0-9a-f]{32})\/[^/]*$/;

export function readUser(content: unknown, at?: { conversation: number; entry: number }): { text: string; files?: FileRef[] } {
  if (!Array.isArray(content)) return { text: textOf(content) };
  const texts: string[] = [];
  let files: FileRef[] = [];
  for (const part of content) {
    if (part.type !== "text") continue;
    if (!files.length && part.text.startsWith("<attachments>\n") && part.text.endsWith("\n</attachments>")) {
      files = part.text.split("\n").flatMap((line: string): FileRef[] => {
        const m = ATTACHMENT.exec(line);
        if (!m) return [];
        const path = unescape(m[2]);
        return [{ name: path.split("/").pop()!, photo: m[1] === "image", type: unescape(m[3]), bytes: Number(m[4]), id: KEPT.exec(path)?.[1], ...(m[5] ? { width: Number(m[5]), height: Number(m[6]) } : {}) }];
      });
    } else {
      texts.push(part.text);
    }
  }
  // Messages from before files were kept.
  if (!files.length && at) files = imagesOf(content, at);
  return { text: texts.join(""), files: files.length ? files : undefined };
}

export function imagesOf(content: unknown, at: { conversation: number; entry: number }): FileRef[] {
  if (!Array.isArray(content)) return [];
  return content
    .filter((part) => part.type === "image")
    .map((part, index) => ({ name: `image.${String(part.mimeType).split("/").pop()}`, photo: true, type: part.mimeType, bytes: part.media?.bytes, width: part.media?.width, height: part.media?.height, media: { ...at, index } }));
}

export function sentFiles(files: unknown): FileRef[] {
  return (Array.isArray(files) ? files : []).map((f) => ({
    name: String(f.name ?? "file"),
    photo: String(f.mimeType).startsWith("image/") && !!f.width,
    type: String(f.mimeType),
    bytes: f.bytes,
    width: f.width,
    height: f.height,
    id: f.id,
  }));
}

export const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const shortPath = (path: unknown) => (typeof path === "string" ? path : "").replace(/^\/(?:home|Users)\/[^/]+/, "~");

export function aboutOf(name: string, args: Json): string {
  const text = (...keys: string[]) => keys.map((k) => args[k]).filter((v) => typeof v === "string" || typeof v === "number").join(" ");
  switch (name) {
    case "bash":
      return text("command").trim();
    case "codemode":
      return text("code").trim();
    case "read": {
      const from = args.offset as number | undefined;
      const range = from || args.limit ? `:${from ?? 1}${args.limit ? `-${(from ?? 1) + args.limit - 1}` : ""}` : "";
      return shortPath(args.path) + range;
    }
    case "write":
    case "edit":
      return shortPath(args.path);
    case "memory":
      return text("command", "path");
    case "history_read":
      return text("link") || "this chat";
    case "send_file":
      return (Array.isArray(args.paths) ? args.paths : []).map((p: unknown) => String(p).split("/").pop()).join(", ");
    case "timer":
      return text("action", "title");
    case "channel":
    case "subagent":
      return text("action", "channel", "name");
    default:
      return String(Object.values(args).find((v) => typeof v === "string") ?? "");
  }
}

export function outputOf(name: string, args: Json, result: Json | undefined): string | undefined {
  if (result && !result.isError) {
    if (name === "edit") {
      return result.details?.diff || (Array.isArray(args.edits) ? args.edits : [args])
        .flatMap((e: Json) => [...lines(e.oldText).map((l) => `-${l}`), ...lines(e.newText).map((l) => `+${l}`)])
        .join("\n");
    }
    if (name === "write") return String(args.content ?? "");
  }
  const raw = result && textOf(result.content);
  const text = (raw?.includes("harness>") ? raw.replace(/<\/?harness>/g, "") : raw)?.trim();
  // The row already says that it was stopped.
  if (text && /^\[error\] Tool \w+ was aborted$/.test(text)) return undefined;
  return (name === "codemode" ? text?.replace(/^Script completed\n(Wall time[^\n]*\n?)?(Output:\s*)?/, "") : text) || undefined;
}
const lines = (text: unknown) => String(text ?? "").split("\n");

const REPORT = /^<subagent name="([^"]*)" conversation="(\d+)" status="(\w+)"[^>]*>([\s\S]*)<\/subagent>$/;
/** See server/src/reports.ts. */
export function readReport(text: string) {
  const m = REPORT.exec(text.trim());
  return m && { name: unescape(m[1]), conversation: Number(m[2]), status: m[3], markdown: m[4].trim() };
}

export const readTimer = (text: string) =>
  (/^<tau:timer [^>]*>\n([\s\S]*)\n<\/tau:timer>$/.exec(text.trim())?.[1] ?? text).replace(/&lt;(\/?)tau:timer/g, "<$1tau:timer");

/** Without the text and tags around it. */
export const readSummary = (text: string) => {
  const at = text.indexOf("<summary>\n");
  return (at < 0 ? text : text.slice(at + 10)).replace(/^<summary>\n/, "").replace(/(\n?<\/summary>\s*)+$/, "").trim();
};

export const lastLine = (last?: { kind: string; text: string; ended?: "failed" | "stopped" }) =>
  last?.ended === "failed" ? "Failed" : last?.ended === "stopped" || (last?.kind === "pi.tool-result" && /was aborted/.test(last.text)) ? "Stopped" : plainLine(last?.text ?? "");
export const plainLine = (markdown: string) =>
  plainMath(markdown)
    .replace(/<\/?harness>/g, "")
    .replace(/```\w*/g, "")
    .replace(/(\|\s*:?-{2,}:?\s*)+\|/g, "|")
    .replace(/^[ \t]*\|[ \t]*$/gm, "")
    .replace(/^[ \t]*\|(.*?)\|?[ \t]*$/gm, (_, row: string) => row.trim().replace(/\s*\|[\s|]*/g, ", "))
    .replace(/^\s*(#{1,6}|>|[-*]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|`|\$\$/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** Finds the innermost message of a provider's JSON error. */
export function errorText(raw: string): string {
  const text = raw.trim();
  const brace = text.indexOf("{");
  if (brace < 0) return text;
  let json: unknown;
  try {
    json = JSON.parse(text.slice(brace));
  } catch {
    return text;
  }
  const message = (v: any): string | undefined =>
    v && typeof v === "object" ? (message(v.error) ?? (typeof v.message === "string" && v.message ? v.message : undefined)) : typeof v === "string" && v ? v : undefined;
  const found = message(json);
  const prefix = text.slice(0, brace).trim();
  return !found ? text : prefix ? `${prefix}: ${found}` : found;
}

export const reasonOf = (raw: string) => {
  const text = errorText(raw).split(/\n|; stack=|\s+at \w+ \(/)[0].trim();
  return text.length > 200 ? `${text.slice(0, 200).trimEnd()}…` : text;
};

const REASONS: [RegExp, string][] = [
  [/overloaded|at capacity|high demand|server_busy|servers are currently busy/, "The provider is overloaded"],
  [/rate.?limit|too many requests|\b429\b|resourceexhausted/, "The provider is over its limit"],
  [/\b40[13]\b|api.?key|unauthori[sz]ed|authentication|not configured/, "The provider didn't accept the account"],
  [/timed? ?out|timeout/, "The provider timed out"],
  [/network|connection|socket|fetch failed|econn|enotfound|eai_again|getaddrinfo|other side closed|terminated|stream (was interrupted|ended)|ended without/, "The connection to the provider was lost"],
  [/\b5\d\d\b|server.?error|internal.?error|unavailable|upstream|provider returned/, "The provider had an error"],
];
export const errorReason = (raw: string) => REASONS.find(([pattern]) => pattern.test(raw.toLowerCase()))?.[1] ?? "The model returned an error";
