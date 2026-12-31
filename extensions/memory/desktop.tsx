import { extension, settingsPages } from "tau";
import { keepDrafts, Memory } from "./Memory";

export default extension((tau) => {
  void keepDrafts();
  tau.add(settingsPages, { title: "Memory", icon: "brain", tint: ["#ff8fc0", "#e6488e"], of: "server", order: 3, finds: ["Memory Files", "Dreaming"], Draw: (props) => <Memory file={props.item} /> });
});
