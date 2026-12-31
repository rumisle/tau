// Small extensions for the tests: each shows one thing an extension can do, or go wrong at.

import type { Extension } from "./core/extension";
import blueBubbles from "./samples/blue-bubbles/desktop";
import brokenBubbles from "./samples/broken-bubbles/desktop";
import brokenShell from "./samples/broken-shell/desktop";
import copy from "./samples/copy/desktop";
import duplicateChat from "./samples/duplicate-chat/desktop";
import greenBubbles from "./samples/green-bubbles/desktop";
import messageTimes from "./samples/message-times/desktop";
import wordCount from "./samples/word-count/desktop";

export const ALL: Extension[] = [
  { id: "blue-bubbles", title: "Blue Bubbles", about: "", start: blueBubbles },
  { id: "broken-bubbles", title: "Broken Bubbles", about: "", start: brokenBubbles },
  { id: "broken-shell", title: "Broken Shell", about: "", shell: true, start: brokenShell },
  { id: "copy", title: "Copy", about: "", start: copy },
  { id: "duplicate-chat", title: "Duplicate Chat", about: "", start: duplicateChat },
  { id: "green-bubbles", title: "Green Bubbles", about: "", start: greenBubbles },
  { id: "message-times", title: "Message Times", about: "", start: messageTimes },
  { id: "word-count", title: "Word Count", about: "", start: wordCount },
];
