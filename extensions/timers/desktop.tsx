import { extension, failed, settingsGroups, settingsPages } from "tau";
import { configure, settings } from "tau/models";
import { Choose, Row } from "tau/settings";
import { MOD_KEY } from "tau/ui";
import { Timers } from "./Timers";

const zoneHere = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const city = (zone: string) => zone.split("/").at(-1)!.replaceAll("_", " ");
const HERE = MOD_KEY === "Meta" ? "This Mac" : "This Computer";
function zones() {
  const own = settings()?.systemTimeZone;
  const at = settings()?.timeZone;
  return [
    ...(own ? [{ value: "", label: `Server's (${city(own)})` }] : []),
    ...(zoneHere && zoneHere !== own ? [{ value: zoneHere, label: `${HERE}'s (${city(zoneHere)})` }] : []),
    ...(at && at !== zoneHere ? [{ value: at, label: city(at) }] : []),
  ];
}

export default extension((tau) => {
  tau.add(settingsPages, { title: "Timers", icon: "timer", tint: ["#b07cff", "#6a3df0"], of: "server", order: 4, finds: ["Reminders", "Schedules"], Draw: (props) => <Timers timer={props.item} /> });
  tau.add(settingsGroups, {
    page: "server",
    title: "Agents",
    order: 4,
    finds: ["Time Zone"],
    Draw: () => (
      <Row label="Time zone">
        <Choose label="Time zone" of={zones()} value={settings()?.timeZone ?? ""} onPick={(zone) => void configure({ timeZone: zone || null }).catch(failed("Couldn't change the setting"))} />
      </Row>
    ),
  });
});
