import { checkForUpdates, commands, extension, updateReady } from "tau";
import { SIDE } from "tau/look";
import { barNotes } from "extensions/tabs";
import { Update } from "./Update";

export default extension((tau) => {
  tau.add(commands, { id: "check", title: "Check for Updates…", order: 18, finds: "Upgrade Version Relaunch", run: () => void checkForUpdates() });
  tau.add(barNotes, { shown: () => !!updateReady(), Draw: ({ side }) => (side ? <Update label="Relaunch to Update" height={SIDE.pill.height} /> : <Update label="Update" />) });
});
