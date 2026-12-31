import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { command, deleteRange, insertContentAt, selectAll, setNodeSelection, setTextSelection, undo } from "nsh/base";
import { said } from "../../core/ui/notice";
import { Draft, draftOf, loadDrafts } from "../../../extensions/chat/Field";

const q = (s: string) => `<tau:quote>\n${s}\n</tau:quote>`;
const TWO = `${q("first")}\nbetween\n${q("second")}`;
const settled = () => new Promise((r) => setTimeout(r, 5));

async function quoting(text: string, select: (d: Draft) => void) {
  const d = new Draft(text);
  select(d);
  await settled();
  d.quote("new");
  await settled();
  return d.text();
}

test("quoting works whatever is selected in the field: a place, words, a whole quote, everything", async () => {
  const after = `${TWO}\n${q("new")}`;
  expect(await quoting(TWO, (d) => d.editor.run(selectAll()))).toBe(after);
  expect(await quoting(TWO, (d) => d.end())).toBe(after);
  expect(await quoting(TWO, (d) => d.editor.run(setNodeSelection(0)))).toBe(`${q("first")}\n${q("new")}\nbetween\n${q("second")}`);
  expect(await quoting(TWO, (d) => d.editor.run(setTextSelection(3)))).toBe(`${q("first")}\n${q("new")}\nbetween\n${q("second")}`);
  expect(await quoting(TWO, (d) => (d.editor.run(selectAll()), d.editor.run(command("deleteSelection"))))).toBe(q("new"));
  expect(await quoting("", () => {})).toBe(q("new"));
});

test("what is taken away at a press comes back alone", () => {
  const d = new Draft("");
  for (const [i, c] of [..."onetwo"].entries()) d.editor.run(insertContentAt(1 + i, c));
  d.step();
  d.editor.run(deleteRange({ from: 4, to: 7 }));
  expect(d.text()).toBe("one");
  d.editor.run(undo());
  expect(d.text()).toBe("onetwo");
});

test("a few words quoted within a line stay in it; many are a block after it", async () => {
  const d = new Draft("see here");
  d.end();
  d.quote("a few");
  d.quote("a line\nand another");
  await settled();
  expect(d.text()).toBe(`see here<tau:quote>a few</tau:quote> \n${q("a line\nand another")}`);
});

test("every selection reads: none of them throws as the field follows it", async () => {
  for (const text of ["", "one", TWO, q("only"), "a <tau:quote>b</tau:quote> c"]) {
    const d = new Draft(text);
    d.editor.run(selectAll());
    await settled();
    for (let at = 0; at < 40; at++) {
      d.editor.run(setNodeSelection(at));
      d.editor.run(setTextSelection(at));
      await settled();
    }
    expect(d.text()).toBe(text);
  }
});

test("a draft comes back without the files that cannot be read any more, and says so", async () => {
  await Storage.setItem("drafts", JSON.stringify({ v900: { text: "look", files: [{ name: "big.png", photo: true, type: "image/png", path: "/nowhere/big.png" }, { name: "kept.png", photo: true, type: "image/png", id: "7" }] } }));
  await loadDrafts();
  expect(draftOf("v900").text()).toBe("look");
  expect(draftOf("v900").files().map((f) => f.name)).toEqual(["kept.png"]);
  expect(said()?.text).toBe("big.png has to be attached again");
});

test("a file dropped again is there once", () => {
  const draft = draftOf("v901");
  const file = (path: string) => ({ name: "a.png", photo: true, type: "image/png", path, from: "/x/a.png" });
  draft.addFiles([file("/1"), file("/2")]);
  draft.addFiles([file("/3")]);
  expect(draft.files().map((f) => f.path)).toEqual(["/1"]);
});
