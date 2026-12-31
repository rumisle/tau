import { extension } from "tau";
import { Bubble } from "extensions/chat";

export default extension((tau) => {
  tau.draw(Bubble, () => {
    throw new Error("This one never works");
  });
});
