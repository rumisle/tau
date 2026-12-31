import { expect, open, test } from "nsh/test";

// Tests of scrolling with the real pane (docs/reading-position.md). Numbers scroll by that many points; "wait" is ten
// seconds without input.
const LINE = 33;
const [CONTEXT, FOLLOW] = [64, 48];

/** On a Mac (`--target macos`) these run in real time. */
const SLOW = 180_000;

async function chat(...steps: (string | number)[]) {
  const app = await open("./Chat.fixture.tsx", { width: 1200, height: 760, platform: "macos" as const, clock: {} });
  const run = async (...steps: (string | number)[]) => {
    for (const s of steps) {
      if (typeof s === "number") await app.scroll("id:transcript", s);
      // In short steps, because the list on a Mac reports a long scroll only at its end.
      else if (s === "wait") for (let i = 0; i < 20; i++) await app.wait(500);
      else await app.press(`label:do ${s}`);
      await app.wait(700);
    }
    await app.press("label:do look");
    const { place, newest } = JSON.parse(app.texts("id:probe").join(""));
    return {
      top: `${place.key}+${Math.round(place.offset)}`,
      row: place.key as string,
      into: place.offset as number,
      follows: place.end as boolean,
      seen: newest as boolean,
      button: app.count("label:Scroll to Bottom") > 0,
    };
  };
  const y = (words: string) => Math.round(app.layout(`text:${words}`)!.y);
  await app.wait(2600);
  return { app, run, y, now: await run(...steps) };
}
const END = { follows: true, seen: true, button: false };
const state = ({ follows, seen, button }: Awaited<ReturnType<typeof chat>>["now"]) => ({ follows, seen, button });

test("a chat opens at its end, and there again; further up it opens as it was left, whatever came", async () => {
  const c = await chat();
  expect(state(c.now)).toEqual(END);
  expect((await c.run("leave", "come")).top).toBe(c.now.top);
  const up = await c.run(-700);
  expect(state(up)).toEqual({ follows: false, seen: true, button: true });
  const y = c.y("Question 125");
  expect((await c.run("leave", "come")).top).toBe(up.top);
  expect(c.y("Question 125")).toBe(y);
  expect(await c.run("leave", "long answer", "come")).toEqual({ ...up, seen: false });
}, SLOW);

test("left at its end, what came since is shown from the last lines seen, unread until its end was in view", async () => {
  const c = await chat();
  const was = JSON.parse(c.app.texts("id:probe").join("")).place.low;
  const back = await c.run("leave", "long answer", "come");
  expect([back.row, Math.round(was.offset - back.into)]).toEqual([was.key, CONTEXT]);
  expect(state(back)).toEqual({ follows: false, seen: false, button: true });
  await c.app.press("label:Scroll to Bottom");
  expect(state(await c.run())).toEqual(END);
}, SLOW);

test("left right after asking, it opens with the question at the top and the answer under it", async () => {
  const c = await chat("ask", "leave", "long answer", "come");
  expect(c.now.top).toBe("t130+0");
  expect(c.now.seen).toBe(false);
}, SLOW);

test("until the server has said what came, a chat stands where the copy kept here puts it; then from what came", async () => {
  const c = await chat("leave", "kept", "come", "long answer", "caught up");
  expect(c.now.row).toBe("t129/text:0");
  expect(state(c.now)).toEqual({ follows: false, seen: false, button: true });
  const more = await chat();
  const y = more.y("Question 129");
  await more.run("leave", "kept", "long answer", "come");
  expect(Math.abs(more.y("Question 129") - y)).toBeLessThan(2);
  const up = await chat(-700);
  expect((await up.run("leave", "kept", "come", "long answer", "caught up")).top).toBe(up.now.top);
}, SLOW);

test("scrolled before the server has said what came, it stays where the user went", async () => {
  const c = await chat("leave", "kept", "come");
  // Tests on a Mac cannot turn the wheel.
  if (!(await c.app.wheel("id:transcript", { y: -300 }).then(() => true, () => false))) return;
  const up = await c.run();
  expect(up.follows).toBe(false);
  expect((await c.run("caught up")).top).toBe(up.top);
  expect(state(await c.run("answer"))).toEqual({ follows: false, seen: false, button: true });
}, SLOW);

test("left right after the way down, it opens from the last lines seen there, not from those passed on the way", async () => {
  const c = await chat(-700, "sent");
  const back = await c.run("leave", "long answer", "come");
  const { place } = JSON.parse(c.app.texts("id:probe").join(""));
  expect(place.key).toBe("t129/text:0");
  expect(back.seen).toBe(false);
}, SLOW);

test("read further up, nothing that comes below moves it; its dot goes once all is marked as read", async () => {
  const c = await chat(-700);
  const y = c.y("Question 125");
  const more = await c.run("answer", "long answer");
  expect([more.top, c.y("Question 125")]).toEqual([c.now.top, y]);
  expect(state(more)).toEqual({ follows: false, seen: false, button: true });
  await c.run(-20);
  expect(JSON.parse(c.app.texts("id:probe").join("")).place.unseen).toBe(true);
  expect(state(await c.run("leave", "come"))).toEqual(state(more));
  expect((await c.run("read all")).seen).toBe(true);
  expect(state(await c.run("answer", "sent"))).toEqual(END);
}, SLOW);

test("at its end it follows an answer as it is written, and one that comes whole", async () => {
  const c = await chat("ask");
  for (let i = 0; i < 20; i++) expect(state(await c.run("say more"))).toEqual(END);
  expect(state(await c.run("finish", "long answer", "answer"))).toEqual(END);
  expect((await c.run(-(FOLLOW - 10), "answer")).follows).toBe(true);
  expect((await c.run(-(FOLLOW + 10), "answer")).follows).toBe(false);
}, SLOW);

test("scrolled up while it is written it stays, and back at the end it follows again", async () => {
  const c = await chat("ask", ...Array(8).fill("say more"), -200);
  const y = c.y("Question 130");
  const more = await c.run("say more", "say more");
  expect([more.follows, c.y("Question 130")]).toEqual([false, y]);
  expect(state(await c.run(200 + 2 * LINE + FOLLOW, "say more"))).toEqual(END);
}, SLOW);

test("its pane made narrow, low and whole again, and its text larger and smaller: the end stays the end, another place its row", async () => {
  const ways = ["narrow", "low", "full", "larger", "smaller"];
  const c = await chat();
  for (const way of ways) expect(state(await c.run(way))).toEqual(END);
  expect((await c.run()).top).toBe(c.now.top);
  const up = await chat(-700);
  for (const way of ways) expect((await up.run(way)).row).toBe(up.now.row);
  expect((await up.run()).top).toBe(up.now.top);
  const at = await up.run("leave", "larger", "come");
  expect([at.row, Math.round(at.into / up.now.into * 10) / 10]).toEqual([up.now.row, 1.5]);
}, SLOW);

test("as its pane takes another height, the end is in it on every frame", async () => {
  const c = await chat();
  const foot = () => c.app.layout("id:transcript")!.height - c.app.layout("text:Question 129")!.y;
  const was = foot();
  await c.app.press("label:do low");
  for (let i = 0; i < 40; i++) {
    await c.app.wait(16);
    // The first frame has the new height before the list knows of it.
    if (i > 1) expect(Math.abs(foot() - was)).toBeLessThan(2);
  }
}, SLOW);

test("older turns load above what is read, which stays", async () => {
  const c = await chat(-700);
  const y = c.y("Question 125");
  expect((await c.run("older", "older")).top).toBe(c.now.top);
  expect(c.y("Question 125")).toBe(y);
  expect(state(await (await chat("older")).run())).toEqual(END);
  const top = await chat("loads", -9000);
  expect(top.now.row).not.toBe("t60");
}, SLOW);

test("behind another window it follows only until something unseen would leave the view", async () => {
  const c = await chat("ask", "stream behind", "wait", "wait");
  expect(c.y("Question 130")).toBeLessThan(2 * CONTEXT);
  expect(c.y("Question 130")).toBeGreaterThan(-CONTEXT - LINE);
  expect(state(await chat("answer behind", "wait").then((c) => c.now))).toEqual(END);
  expect(state((await chat("long answer behind", "wait", "front")).now)).toEqual(END);
  const up = await chat(-700);
  expect((await up.run("long answer behind", "wait", "front")).top).toBe(up.now.top);
}, SLOW);

test("a match is brought a third down the view, and what comes then does not move it", async () => {
  const c = await chat("find");
  const at = () => c.y("Question 104");
  const y = at();
  expect(c.now.follows).toBe(false);
  expect(y).toBeGreaterThan(100);
  expect(y).toBeLessThan(250);
  expect((await c.run("long answer")).top).toBe(c.now.top);
  expect(at()).toBe(y);
}, SLOW);

test("a way to a match given up for one that is not here leaves the view the user's: at the end it follows", async () => {
  // Twice, because rows are measured the first time they pass.
  const c = await chat("find, then what is not here", "no find", 9000, 9000);
  expect(state(c.now)).toEqual(END);
  expect(state(await c.run("answer"))).toEqual(END);
}, SLOW);

test("from message to message: the one before, the next, and past the last the end", async () => {
  const c = await chat("message up");
  const rows = [c.now.row, (await c.run("message up")).row, (await c.run("message up")).row, (await c.run("message down")).row];
  expect(rows).toEqual(["t127", "t126", "t125", "t126"]);
  const top = c.y("Question 126");
  expect((await c.run("message down")).row).toBe("t127");
  expect(Math.abs(c.y("Question 127") - top)).toBeLessThan(3);
  expect(state(await c.run("message down", "message down", "message down"))).toEqual(END);
}, SLOW);

test("a command's report is not a message to stop at", async () => {
  const c = await chat("answer", "report", "report", "answer", "answer", "answer", "answer");
  const rows = [];
  for (let i = 0; i < 5; i++) rows.push((await c.run("message up")).row);
  expect(rows).toContain("t133");
  expect(rows).toContain("t130");
  expect(rows).not.toContain("t132");
  expect(rows).not.toContain("t131");
}, SLOW);

test("before the first message loaded, older ones are loaded", async () => {
  const c = await chat("loads", "top", "message up", "message up");
  expect(Number(c.now.row.slice(1))).toBeLessThan(100);
}, SLOW);

test("a page keeps a little of the last on screen; the top and the end are a press away", async () => {
  const c = await chat("page up");
  const up = c.now;
  expect(up.follows).toBe(false);
  await c.run("page up");
  const back = await c.run("page down");
  expect([back.row, Math.round(back.into)]).toEqual([up.row, Math.round(up.into)]);
  expect(state(await c.run("page down"))).toEqual(END);
  expect((await c.run("top")).row).toBe("t100");
  expect(state(await c.run("sent"))).toEqual(END);
}, SLOW);

test("a chat shorter than its pane follows as it outgrows it", async () => {
  const c = await chat("short", "ask");
  for (let i = 0; i < 16; i++) expect(state(await c.run("say more"))).toEqual(END);
  expect(c.y("Question 202")).toBeLessThan(100);
  expect(state(await (await chat("short")).run("long answer"))).toEqual(END);
}, SLOW);

test("the page a chat begins with, scrolled in a low pane with its window behind another, is not the chat: read, it is at its end", async () => {
  const { app } = await chat("low");
  for (const act of ["empty", "lower, then read in a full pane, behind"]) {
    await app.press(`label:do ${act}`);
    await app.wait(700);
  }
  for (let i = 0; i < 8; i++) await app.wait(500);
  const { place, newest, n } = JSON.parse(app.texts("id:probe").join(""));
  expect([n, place.end, newest]).toEqual([30, true, true]);
}, SLOW);

test("a run of steps opens and closes under the pointer: at the end, further up, and with too little below it", async () => {
  const c = await chat("work");
  const at = () => Math.round(c.app.layout("label:Ran 20 commands")!.y);
  const press = async () => {
    await c.app.press("label:Ran 20 commands");
    // On every frame of the way, not only after it.
    const ys = [];
    for (let i = 0; i < 20; i++) {
      await c.app.wait(16);
      ys.push(at());
    }
    return [...new Set(ys)];
  };
  const y = at();
  expect(await press()).toEqual([y]);
  expect((await c.run()).follows).toBe(false);
  expect(await press()).toEqual([y]);
  expect(state(await c.run())).toEqual(END);
  await press();
  await c.run(200);
  expect(await press()).toEqual([y - 200]);
  expect((await c.run()).button).toBe(false);
  // The empty space goes as one scrolls up.
  await c.run(-80);
  expect(at()).toBe(y - 120);
  await c.app.scroll("id:transcript", 60).catch(() => {});
  await c.run();
  expect(at()).toBe(y - 120);
}, SLOW);

test("what comes fills the empty space a closed run left, is read there, and then is followed", async () => {
  const c = await chat("work");
  await c.app.press("label:Ran 20 commands");
  await c.run(200);
  await c.app.press("label:Ran 20 commands");
  const was = await c.run();
  const now = await c.run("ask");
  expect([now.top, now.seen]).toEqual([was.top, true]);
  expect(state(await c.run(...Array(8).fill("say more")))).toEqual(END);
}, SLOW);

test("opened while the agent works, a run stays where it is as steps come; closed, its end is followed again", async () => {
  const c = await chat("start work");
  const at = () => Math.round(c.app.layout("label:Working")!.y);
  const y = at();
  await c.app.press("label:Working");
  const more = await c.run("step", "step", "step", "step");
  expect([at(), more.follows]).toEqual([y, false]);
  await c.app.press("label:Working");
  expect(state(await c.run("step"))).toEqual(END);
}, SLOW);

test("in a chat that never scrolled, a step opened and closed leaves it following", async () => {
  const c = await chat("empty", "start work");
  await c.app.press("label:Working");
  await c.app.wait(700);
  await c.app.press("label:Working");
  await c.run("step", "ask");
  expect(state(await c.run(...Array(24).fill("say more")))).toEqual(END);
}, SLOW);

test("a pane that gets narrower behind another window stays at its end", async () => {
  const c = await chat();
  await c.app.press("label:do narrow behind");
  for (let i = 0; i < 10; i++) await c.app.wait(500);
  expect(c.app.count("label:Scroll to Bottom")).toBe(0);
  expect(JSON.parse(c.app.texts("id:probe").join("")).place.end).toBe(true);
}, SLOW);
