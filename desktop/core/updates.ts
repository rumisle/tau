// Updates of the app itself. They belong to the core, and start before the rest of it, so that a version whose window is
// broken still finds its update.

import { keepUpdated } from "../base/updates";

export { checkForUpdates, ready as updateReady, relaunch } from "../base/updates";
keepUpdated();
