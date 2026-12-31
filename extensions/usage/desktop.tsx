import { extension, settingsPages } from "tau";
import { Usage } from "./Usage";

export default extension((tau) => tau.add(settingsPages, { title: "Usage", icon: "chart", tint: ["#ffb45e", "#f07f1c"], of: "server", order: 2, finds: ["Cost", "Tokens", "Models", "Top Chats"], Draw: () => <Usage /> }));
