// Turns what the user typed (a name, an address, a setup link, or everything `tau setup` printed) into the addresses to
// try, and finds the one that answers.

export interface Typed {
  origins: string[];
  token?: string;
}

export interface Config {
  origin: string;
  token?: string;
  label?: string;
  machine?: string;
}

const PORT = 7878;

/** On this computer or a private network, a token may go over plain HTTP. */
const SELF = /^(localhost|127\.\d+\.\d+\.\d+)$/;
const NEAR = /^([\w-]+|.+\.local|.+\.ts\.net|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)$/;

const LINK = /(https?:\/\/[\w.-]+(?::\d+)?)\/?#token=([^\s"'`<>，。；：）】」]*[^\s"'`<>，。；：）】」.,;:!?)\]}])/gi;

export function readAddress(text: string): Typed | undefined {
  const links = [...text.matchAll(LINK)];
  if (links.length) {
    const self = (origin: string) => (SELF.test(hostOf(origin)) ? 1 : 0);
    const origins = [...new Set(links.map((l) => l[1].toLowerCase()))].sort((a, b) => self(a) - self(b));
    return { origins, token: decoded(links[0][2]) };
  }
  const m = /^(https?:\/\/)?([\w.-]+)(:\d+)?(\/\S*)?$/i.exec(text.trim());
  if (!m || (!m[1] && !m[3] && (m[4] ?? "").replace(/\/+$/, ""))) return undefined;
  const [scheme, host, port] = [m[1]?.toLowerCase(), m[2].toLowerCase(), m[3] ?? ""];
  if (scheme) return { origins: [`${scheme}${host}${port}`] };
  const near = SELF.test(host) || NEAR.test(host);
  if (port) return { origins: near ? [`http://${host}${port}`, `https://${host}${port}`] : [`https://${host}${port}`] };
  return { origins: near ? [`http://${host}:${PORT}`, `https://${host}`] : [`https://${host}`, `https://${host}:${PORT}`] };
}

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export const hostOf = (origin: string) => origin.replace(/^https?:\/\//, "").replace(/:\d+$/, "");
export const nameOf = (origin: string) => origin.replace(/^https?:\/\//, "");

export const shortName = (machine: string) => (/^[\d.]+$/.test(machine) ? machine : machine.split(".")[0]);

export type Answer = "ok" | "token" | "other" | "none";

export async function ask({ origin, token }: Config, within = 8000): Promise<Answer> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), within);
  try {
    const answer = await fetch(`${origin}/auth`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: stop.signal });
    if (answer.status === 204) return "ok";
    const said = answer.status === 401 ? ((await answer.json().catch(() => undefined)) as { error?: { code?: string } } | undefined) : undefined;
    return said?.error?.code === "unauthorized" ? "token" : "other";
  } catch {
    return "none";
  } finally {
    clearTimeout(timer);
  }
}

/** Asks every address at once without the token, then gives it only to the one that is a tau server. */
export async function find(typed: Typed): Promise<{ answer: Answer; origin: string }> {
  const asked = typed.origins.map((origin) => ask({ origin }));
  let best: { answer: Answer; origin: string } = { answer: "none", origin: typed.origins[0] };
  for (const [i, answers] of asked.entries()) {
    const origin = typed.origins[i];
    const answer = await answers;
    if (answer === "ok") return { answer, origin };
    if (answer === "token") return { answer: typed.token ? await ask({ origin, token: typed.token }) : "token", origin };
    if (answer === "other" && best.answer === "none") best = { answer, origin };
  }
  return best;
}
