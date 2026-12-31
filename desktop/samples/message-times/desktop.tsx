import { extension } from "tau";
import { beside } from "extensions/chat";

export default extension((tau) => {
  tau.add(beside, (message) => message.time);
});
