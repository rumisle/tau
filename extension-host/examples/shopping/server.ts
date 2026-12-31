import { randomUUID } from "node:crypto";
import { extension, obj, str, tool, tools } from "tau/server";
import { add, type Item, items, remove } from "./contract";

export default extension((tau) => {
  const list = tau.keep<Item[]>("items", []);
  const put = (text: string) => list.change((now) => void now.push({ id: randomUUID(), text }));

  tau.provide(items, () => list());
  tau.handle(add, ({ text }) => put(text));
  tau.handle(remove, ({ id }) => list.change((now) => now.filter((x) => x.id !== id)));

  tau.add(
    tools,
    tool({
      name: "shopping_list",
      about: "Adds things to the user's shopping list, which they see beside the chat, and returns the whole list. Without things to add it only returns the list.",
      takes: obj({ add: str({ description: "One thing on each line, or empty" }) }),
      run: async ({ add }) => {
        for (const text of add.split("\n").map((x) => x.trim()).filter(Boolean)) await put(text);
        return list().map((x) => x.text).join("\n") || "The list is empty";
      },
    }),
  );
});
