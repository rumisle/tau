import { extension } from "tau";
import { foot } from "extensions/chat";

export default extension((tau) => {
  tau.add(foot, { label: ({ text }) => `${count(text)} words` });
});

/** A Chinese or Japanese character counts as a word. */
const count = (text: string) => text.match(/[\u3040-\u30ff\u3400-\u9fff]|[^\s\u3040-\u30ff\u3400-\u9fff\p{P}]+/gu)?.length ?? 0;
