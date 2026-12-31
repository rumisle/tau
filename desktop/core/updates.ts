// Updates of the app itself, from GitHub's latest release. A newer version is downloaded quietly and installed when the
// app quits, or at once when the user relaunches. This starts before the rest of the app, so that a version whose window
// is broken still finds its update.

import { openUrl, signal, untracked } from "nsh";
import * as Updater from "nsh/updater";
import { failed, say } from "./ui/notice";
import { INSTALLER } from "./system";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LATEST = "https://github.com/rumisle/tau/releases/latest/download/";

/** The version that is downloaded and waits for the app to quit. */
export const updateReady = signal<string | null>(null);

type Source = Pick<typeof Updater, "checkForUpdate" | "downloadUpdate" | "installOnQuit">;
/** `null`: up to date. `installs` is false where the app cannot replace itself, such as in a disk image. */
type Found = { version: string; installs: boolean } | null;

export async function fetchNewer(from: Source): Promise<Found> {
  const found = await from.checkForUpdate();
  if (!found) return null;
  if (found.canInstall && found.version !== untracked(updateReady)) {
    await from.downloadUpdate();
    await from.installOnQuit();
    updateReady.set(found.version);
  }
  return { version: found.version, installs: found.canInstall };
}

// NSH refuses a second check while one runs.
let running: Promise<Found> | undefined;
let checked = 0;
function fetch() {
  running ??= fetchNewer(Updater)
    .then((found) => ((checked = Date.now()), found))
    .finally(() => (running = undefined));
  return running;
}

function keepUpdated() {
  const check = () => void fetch().catch((e) => console.warn("updates:", e));
  check();
  setInterval(() => Date.now() - checked >= DAY && check(), HOUR);
}

export async function checkForUpdates() {
  const over = say("Checking for updates…", DAY);
  try {
    const found = await fetch();
    if (!found) say("tau is up to date");
    else if (found.installs) say(`tau ${found.version} is ready to install`, 8000, { label: "Relaunch", run: relaunch });
    else say(`tau ${found.version} is out`, 8000, { label: "Download", run: () => void openUrl(LATEST + INSTALLER) });
  } catch (e) {
    failed("Couldn't update tau")(e);
  }
  over();
}

export const relaunch = () => void Updater.installAndRestart().catch(failed("Couldn't update tau"));

keepUpdated();
