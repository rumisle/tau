import { Clipboard, signal } from "nsh";
import { commands, extension, read } from "tau";
import { answer, foot } from "extensions/chat";

export default extension((tau) => {
  const copied = signal<string | undefined>(undefined);
  const copy = (text: string) => {
    void Clipboard.writeText(text);
    copied.set(text);
    setTimeout(() => copied.set(undefined), 1200);
  };
  tau.add(foot, { label: ({ text }) => (copied() === text ? "Copied" : "Copy"), onPress: (a) => copy(a.text) });
  tau.add(commands, { id: "answer", title: "Copy Answer", keys: "shift+mod+c", can: () => !!read(answer), run: () => copy(read(answer)!.text) });
});
