import { plainFormula, plainMath } from "./formulas";
import { expect, test } from "nsh/test";
import { asShown, streamed, wholeWords } from "./markdown";

test("a formula alone on its line stands by itself, but not in code or in a sentence", () => {
  expect(asShown("so\n$$a^2$$\nand $$b$$ too\n```\n$$c$$\n```")).toBe("so\n\\[a^2\\]\nand $$b$$ too\n```\n$$c$$\n```");
  expect(asShown("$$\na\n$$")).toBe("$$\na\n$$");
});

test("Chinese lines of one paragraph join without a space, but not after a heading, nor in code", () => {
  expect(asShown("床前明月光，\n疑是地上霜。\n\n举头")).toBe("床前明月光，疑是地上霜。\n\n举头");
  expect(asShown("## 标题\n正文\n- 一\n- 二\nabc\n中")).toBe("## 标题\n正文\n- 一\n- 二\nabc\n中");
  expect(asShown("```\n一\n二\n```\n三\n四")).toBe("```\n一\n二\n```\n三四");
});

test("tau's own links written bare are links, but not in code", () => {
  expect(asShown("see tau://3fbf1390/812/4 and `tau://3fbf1390/812`\n[a](tau://3fbf1390/7)")).toBe("see <tau://3fbf1390/812/4> and `tau://3fbf1390/812`\n[a](tau://3fbf1390/7)");
});

test("an answer read as it comes is what it is read whole", () => {
  const whole = "一\n二\n\n```\n三\n\n四\n```\n\n$$a$$\n\n- see tau://3fbf1390/8\n\n    echo $中$\n\n五\n六";
  const read = streamed();
  for (let n = 0; n <= whole.length; n++) expect(read(whole.slice(0, n))).toBe(asShown(whole.slice(0, n)));
  expect(read("一\n二")).toBe("一二");
});

test("a text comes in by whole words, each Chinese letter one, and never goes back", () => {
  const text = "The words, wrapped 中文字也是 https://example.com/a/very/long/address/of/a/page end";
  const at = (n: number, more = true) => text.slice(0, wholeWords(text, n, more));
  expect(at(2)).toBe("");
  expect(at(6)).toBe("The ");
  expect(at(10)).toBe("The words,");
  expect(at(21)).toBe("The words, wrapped 中文");
  expect(at(text.length)).toBe(text.slice(0, -3));
  expect(at(text.length, false)).toBe(text);
  let was = 0;
  for (let n = 0; n <= text.length; n++) {
    const now = wholeWords(text, n, true);
    expect(now >= was).toBe(true);
    was = now;
  }
});

test("a formula with words its fonts have no letters for is written in plain signs, else as its source; others stay", () => {
  expect(asShown("$$\\text{命中率}=\\frac{\\text{命中次数}}{\\text{总次数}}$$")).toBe("命中率 = 命中次数 / 总次数");
  expect(asShown("当 $速度 = 10$ 时")).toBe("当 速度 = 10 时");
  expect(asShown("$\\sum_{i} \\text{成本}_i$")).toBe("`\\sum_{i} \\text{成本}_i`");
  expect(asShown("$e^{i\\pi}+1=0$ 和 `$价$`")).toBe("$e^{i\\pi}+1=0$ 和 `$价$`");
  expect(plainFormula("\\frac{a+b}{\\text{总数}}")).toBe("(a + b) / 总数");
});

test("a formula's other ways of writing are read alike", () => {
  const f = "\\text{命中率}=\\frac{\\text{命中}}{\\text{总数}}";
  expect(asShown(`甲\n\n$$\n${f}\n$$\n\n乙`)).toBe("甲\n\n\n命中率 = 命中 / 总数\n\n\n乙");
  expect(asShown(`\\[\n${f}\n\\]`)).toBe("\n命中率 = 命中 / 总数\n");
  expect(asShown(`是 \\(${f}\\) 吧`)).toBe("是 命中率 = 命中 / 总数 吧");
  expect(asShown(`\\[${f}\\]`)).toBe("命中率 = 命中 / 总数");
  expect(asShown("$$\na_1+b\n$$")).toBe("$$\na_1+b\n$$");
  expect(asShown("$$\n\\text{成本}_i")).toBe("$$\n\\text{成本}_i");
});

test("dollars that are no formula's stay, and code is left alone", () => {
  const shown = (s: string) => asShown(s).replaceAll("\\$", "$");
  for (const s of ["一共 $5 到 $6 元", "先设置$HOME和$PATH再运行", "把$HOME/bin加到$PATH里", "正则^abc$和^中文$"]) expect(shown(s)).toBe(s);
  expect(asShown("先$HOME和$PATH和$X")).toBe("先\\$HOME和\\$PATH和$X");
  for (const s of ["甲\n\n    echo $中$ $5\n    b $中$", "\\[注\\]", "````\n```\n$速度 = 1$\n```\n$速度 = 1$\n````", "~~~\n```\n$速 = 1$\n~~~"]) expect(asShown(s)).toBe(s);
  expect(asShown("echo $HOME/$USER")).toBe("echo \\$HOME/\\$USER");
  expect(asShown("the $n$th of $AB = C$")).toBe("the $n$th of $AB = C$");
  expect(plainMath("echo $HOME/$USER 先设置$HOME和$PATH")).toBe("echo $HOME/$USER 先设置$HOME和$PATH");
  expect(plainMath("so $x_1 = 2$")).toBe("so x_1 = 2");
});

test("a joined emoji is not cut however long the row", () => {
  const row = "👨‍👩‍👧".repeat(10);
  for (let n = 25; n <= row.length; n++) expect(row.slice(0, wholeWords(row, n, true)).replaceAll("👨‍👩‍👧", "")).toBe("");
});

test("prices beside formulas: each is what it is", () => {
  const f = "$E=mc^2$";
  expect(asShown(`成本$3，公式${f}成立`)).toBe(`成本\\$3，公式${f}成立`);
  expect(asShown("价格$5，变量$n$是数量")).toBe("价格\\$5，变量$n$是数量");
  expect(asShown("从$5涨到$10。速度\\(\\text{速度}=5\\)，$\\text{平均}$")).toBe("从\\$5涨到\\$10。速度速度 = 5，平均");
  const plain = (t: string) => asShown(t).replaceAll("\\$", "¥");
  expect(plain("$5/月和$n$个")).toBe("¥5/月和$n$个");
  expect(plain("$100k+和$k$")).toBe("¥100k+和$k$");
  expect(plain("先$HOME再$x^2$")).toBe("先¥HOME再$x^2$");
  expect(plain("**$5**和**$x$**")).toBe("**¥5**和**$x$**");
  expect(asShown("so $5 + x$ and $2x$ and $10^3$")).toBe("so $5 + x$ and $2x$ and $10^3$");
  expect(plainMath("成本$3，公式$x^2$")).toBe("成本$3，公式x^2");
});

test("an environment with nothing around it is a formula by itself", () => {
  expect(asShown("看\n\\begin{align}\na &= b \\\\\n\\end{align}\n完")).toBe("看\n\\[\n\\begin{align}\na &= b \\\\\n\\end{align}\n\\]\n完");
  expect(asShown("\\begin{align}\na")).toBe("\\begin{align}\na");
});
