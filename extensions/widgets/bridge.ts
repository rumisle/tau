// What stands before a widget's own page: what it may load, its look, and `tau`, by which it talks to the app. It is
// text, as it runs in the page.

/** Nothing of the app is in the frame, and what a page stores itself goes with it. It may load what a page is made of from https, and send nothing. */
const MAY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; worker-src blob:";

const STYLE = `
*, ::before, ::after { box-sizing: border-box }
::-webkit-scrollbar { width: 11px; height: 11px } ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent } ::-webkit-scrollbar-thumb { background: var(--line) content-box; border: 3px solid transparent; border-radius: 99px }
body { margin: 0; padding: 16px 20px 24px; font: 13.5px/1.5 system-ui, sans-serif; color: var(--text); background: transparent; accent-color: var(--accent); overflow-wrap: break-word }
h1, h2, h3 { line-height: 1.25; margin: 0 0 .6em } h1 { font-size: 20px } h2 { font-size: 17px } h3 { font-size: 14px }
a { color: var(--accent) }
button, input, select, textarea { font: inherit; color: inherit }
button { padding: 5px 12px; border: 0; border-radius: 99px; background: var(--card) } button:hover { filter: brightness(.96) } button:active { filter: brightness(.9) }
input:not([type=checkbox], [type=radio], [type=range], [type=color]), select, textarea { padding: 5px 9px; border: 1px solid var(--line); border-radius: 7px; background: transparent }
table { border-collapse: collapse } th, td { padding: 5px 10px; border-bottom: 1px solid var(--line); text-align: start }`;

const SCRIPT = `(() => {
  const post = (message) => window.nsh.postMessage(JSON.stringify(message));

  const said = new Set();
  const wrong = (error) => {
    const text = String((error && error.stack && !String(error.stack).includes(error.message) ? error + "\\n" + error.stack : (error && error.stack) || error)).slice(0, 1000);
    if (said.size < 20 && !said.has(text)) said.add(text), post({ error: text });
  };
  const log = console.error;
  console.error = (...all) => (wrong(all.map((x) => (typeof x === "string" ? x : (x && x.stack) || JSON.stringify(x))).join(" ")), log.apply(console, all));
  addEventListener("error", (e) => wrong(e.error || e.message));
  addEventListener("unhandledrejection", (e) => wrong(e.reason));
  addEventListener("securitypolicyviolation", (e) => wrong("Not allowed here: " + e.violatedDirective + " " + e.blockedURI));

  const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
  /** By a JSON Merge Patch, into a new object. */
  const merge = (into, patch) => {
    const out = isObject(into) ? { ...into } : {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete out[key];
      else out[key] = isObject(value) ? merge(out[key], value) : value;
    }
    return out;
  };
  /** The patch that makes \`b\` of \`a\`. */
  const between = (a, b) => {
    const patch = {};
    for (const key of Object.keys(a)) if (!(key in b) || b[key] === null) patch[key] = null;
    for (const [key, value] of Object.entries(b)) {
      if (value === null || JSON.stringify(a[key]) === JSON.stringify(value)) continue;
      patch[key] = isObject(value) ? between(isObject(a[key]) ? a[key] : {}, value) : value;
    }
    return patch;
  };

  let server, revision = -1, shown;
  /** Changes made here that the state from the server does not have yet. They lie on top of it. */
  let mine = [];
  let count = 0;
  const watchers = new Set();
  const waiting = new Map();
  const tell = (watcher) => { try { watcher(structuredClone(shown)); } catch (error) { wrong(error); } };
  const show = () => {
    if (!server) return;
    mine = mine.filter((x) => x.revision === undefined || x.revision > revision);
    shown = mine.reduce((now, x) => merge(now, x.patch), server);
    for (const watcher of [...watchers]) tell(watcher);
  };
  const asks = (message) => new Promise((done, failed) => {
    const n = ++count;
    waiting.set(n, { done, failed });
    post({ ...message, n });
  });

  const state = Object.freeze({
    get value() { return structuredClone(shown || {}); },
    watch(watcher) {
      watchers.add(watcher);
      if (shown) tell(watcher);
      return () => void watchers.delete(watcher);
    },
    change(f) {
      if (!shown) return new Promise((done) => { const stop = state.watch(() => { stop && stop(); done(); }); }).then(() => state.change(f));
      const now = structuredClone(shown);
      const other = f(now);
      const patch = between(shown, JSON.parse(JSON.stringify(isObject(other) ? other : now)));
      if (!Object.keys(patch).length) return Promise.resolve();
      const it = { patch, revision: undefined };
      const sent = asks({ patch }).then((at) => { it.revision = at; show(); }, (error) => { mine = mine.filter((x) => x !== it); show(); throw error; });
      sent.catch(() => {});
      mine.push(it);
      show();
      return sent;
    },
  });
  /** A guess such as \`tau.state.done\` says what is meant, and is not just undefined. */
  const told = new Proxy(state, {
    get(it, key) {
      if (typeof key === "string" && !(key in it) && key !== "then" && key !== "toJSON") throw new Error("There is no tau.state." + key + ". The state now is tau.state.value, as in tau.state.value." + key);
      return it[key];
    },
  });
  const send = (value) => {
    if (navigator.userActivation && !navigator.userActivation.isActive) return Promise.reject(new Error("tau.send works only from a click or a key press"));
    return asks({ send: JSON.parse(JSON.stringify(value ?? null)), once: Date.now().toString(36) + Math.random().toString(36).slice(2) });
  };
  Object.defineProperty(window, "tau", { value: Object.freeze({ state: told, send }) });

  const paint = (look) => { for (const [name, value] of Object.entries(look)) document.documentElement.style.setProperty(name, value); };
  addEventListener("message", (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.look) paint(m.look);
    if (m.state && m.state.revision >= revision) { server = m.state.value; revision = m.state.revision; show(); }
    const ask = m.n && waiting.get(m.n);
    if (!ask) return;
    waiting.delete(m.n);
    m.error === undefined ? ask.done(m.is) : ask.failed(new Error(m.error));
  });
  // The app does not see what is pressed in here.
  addEventListener("pointerdown", () => post({ pressed: true }), true);
  addEventListener("click", (e) => {
    const link = e.target.closest && e.target.closest("a[href]");
    if (!link || !/^https?:/.test(link.href)) return;
    e.preventDefault();
    post({ link: link.href });
  });
  post({ ready: true });
})();`;

export type FromPage = { ready?: true; pressed?: true; link?: string; error?: string; n?: number; patch?: Record<string, never>; send?: never; once?: string };

/** `look`: CSS variables, for the first moment. */
export function framed(html: string, look: Record<string, string>): string {
  const own = html.replace(/^\s*<!doctype[^>]*>/i, "");
  const vars = Object.entries(look).map(([name, value]) => `${name}:${value}`).join(";");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${MAY}"><style>:root{${vars}}${STYLE}</style><script>${SCRIPT}</script>${own}`;
}
