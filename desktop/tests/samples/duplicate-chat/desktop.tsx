import { commands, extension } from "tau";

export default extension((tau) => {
  tau.add(commands, { id: "duplicate", title: "Duplicate Chat", keys: "shift+mod+p", run: () => {} });
});
