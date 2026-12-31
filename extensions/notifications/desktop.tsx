import { openUrl } from "nsh";
import { extension, failed, settingsGroups, setupSteps } from "tau";
import { Press, Row, Toggle } from "tau/settings";
import { NOTIFICATION_SETTINGS, SYSTEM_SETTINGS } from "tau/ui";
import { dialogChanges, notifies } from "extensions/chat";
import { Allow } from "./Allow";
import { allowed, askToNotify, notifying, setNotifying, startNotifications, tell } from "./notify";

export default extension((tau) => {
  void startNotifications();
  tau.add(dialogChanges, tell);
  tau.add(notifies, () => notifying() && allowed() === "granted");
  tau.add(setupSteps, { id: "notify", order: 3, wanted: () => allowed() === "default", Draw: (props) => <Allow focused={props.focused} onNext={props.onNext} /> });
  tau.add(settingsGroups, {
    page: "general",
    title: "Notifications",
    order: 3,
    finds: ["Notifications"],
    Draw: () => (
      <Row label="When a chat finishes" detail={allowed() === "denied" ? `Turned off in ${SYSTEM_SETTINGS}` : undefined}>
        <If
          when={allowed() === "denied"}
          else={<Toggle label="When a chat finishes" on={allowed() === "granted" && notifying()} onChange={(on) => (setNotifying(on), on && allowed() !== "granted" && void askToNotify())} />}
        >
          <Press label={`Open ${SYSTEM_SETTINGS}`} onPress={() => void openUrl(NOTIFICATION_SETTINGS).catch(failed(`Couldn't open ${SYSTEM_SETTINGS}`))} />
        </If>
      </Row>
    ),
  });
});
