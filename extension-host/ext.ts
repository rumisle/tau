// The command for whoever changes extensions, mostly an agent.

import fs from "node:fs";
import os from "node:os";
import type { Applied } from "./extensions.ts";

const [what, name, ...more] = process.argv.slice(2);
if (what !== "apply" && what !== "list" && !(["copy", "undo", "off", "on"].includes(what) && name)) {
  console.error(`tau ext apply <name>  check, build and send what changed in one (or several) to the apps, and say how it went. Without a name: in all
tau ext list          what was changed in the app, by whichever chat, and whether it runs
tau ext undo <name>   put one back as it was before the last change, and apply that
tau ext off <name>    turn one off, also one that comes with the app; on <name> turns it on again
tau ext copy <name>   put one that comes with the app into the folder, to change it`);
  process.exit(2);
}
const file = process.env.TOKEN_FILE ?? `${os.homedir()}/.config/tau/token`;
const token = file && fs.readFileSync(file, "utf8").trim();
const socket = new WebSocket(`ws://127.0.0.1:${process.env.PORT ?? 7879}/socket`, token ? ["tau.v1", `tau.token.${Buffer.from(token).toString("base64url")}`] : ["tau.v1"]);
let id = 0;
const ask = <T>(method: string, params: object = {}) =>
  new Promise<T>((resolve, reject) => {
    const mine = ++id;
    socket.addEventListener("message", (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id === mine) m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    });
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
await new Promise<void>((resolve) => {
  let lost = "The server does not run";
  const end = () => (console.error(lost), process.exit(1));
  socket.addEventListener("error", end);
  socket.addEventListener("close", end);
  socket.addEventListener("open", () => ((lost = "The server stopped meanwhile. Apply again to see how it went"), resolve()));
});
const SAYS = {
  running: "runs in the app",
  serves: "runs on the server",
  off: "is in the app, but does not run",
  ready: "is ready. No app is connected, and one takes it when it is",
  sent: "was sent, but the app has not answered, so NOBODY KNOWS WHETHER IT RUNS. It may be asleep, or this version hangs it. Then it is started again without it. Apply again to see",
  failed: "failed, and is not used",
  refused: "is not for this version of the app, which goes on with what it had",
  removed: "was removed",
};
let bad = false;
try {
  await ask("hello", { protocol: 1 });
  if (what === "list") console.log((await ask<{ lines: string[] }>("extensions.list")).lines.join("\n") || "Nothing. The app is as it came");
  else if (what === "copy") console.log((await ask<{ at: string }>("extensions.copy", { id: name })).at);
  else if (what === "off" || what === "on") {
    await ask("extensions.turn", { id: name, on: what === "on" });
    console.log(`${name} is ${what}`);
  } else {
    const { applied, aside } = await ask<{ applied: Applied[]; aside?: string }>(what === "undo" ? "extensions.undo" : "extensions.apply", what === "undo" ? { id: name } : name ? { only: [name, ...more] } : {});
    if (aside) console.log(`What was in the folder is now in ${aside}`);
    if (!applied.length) console.log(what === "undo" ? "The folder is again as what runs, which did not change. Undo again to go a step back" : "Nothing changed since the last apply");
    for (const a of applied) console.log(`${a.id} ${SAYS[a.state]}${a.on ? ` (${a.on})` : ""}${a.why ? `:\n${a.why.replace(/^/gm, "  ")}` : ""}`);
    bad = applied.some((a) => ["failed", "sent", "refused"].includes(a.state));
  }
} catch (e) {
  console.error((e as Error).message);
  bad = true;
}
process.exit(bad ? 1 : 0);
