// Asking for notifications, at the first launch. The system asks only once, so the app explains first.

import { signal } from "nsh";
import { Button, Head, Later, Page, useKeys } from "tau/settings";
import { askToNotify } from "./notify";

export function Allow(props: { focused: boolean; onNext: () => void }) {
  const asking = signal(false);
  const allow = async () => {
    if (asking()) return;
    asking.set(true);
    await askToNotify();
    props.onNext();
  };
  useKeys(() => props.focused, { enter: () => void allow() });
  return (
    <Page>
      <Head icon="bell" tint={["#ff8a7a", "#ef3d3d"]} title="Notifications" words="Get notified when a chat finishes." />
      <Button label="Allow" quiet={asking()} onPress={() => void allow()} />
      <Later label="Skip" onPress={props.onNext} />
    </Page>
  );
}
