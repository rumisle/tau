import "./core/updates";
import { mount } from "nsh";
import { loadShortcuts, nameShortcuts } from "./core/commands";
import { startDelivered } from "./core/extensions/delivered";
import { load, ship, startAll } from "./core/extensions/extension";
import { SettingsWindow } from "./core/settings/settings";
import { loadSetup } from "./core/windows/setup";
import { followModels } from "./core/server/models";
import { followValues } from "./core/extensions/remote";
import { loadServer } from "./core/server/server";
import { loadWorkspace } from "./core/windows/keep";
import { followTitles } from "./core/windows/page";
import { loadShell, Windows } from "./core/windows/window";
import { EXTENSIONS } from "./extensions";

Promise.all([load(), loadShortcuts(), loadSetup()]).then(loadShell).then(() => ship(...EXTENSIONS)).then(startDelivered).catch(console.error).then(startAll).then(nameShortcuts).then(followValues).then(followModels).then(loadWorkspace).then(followTitles).then(loadServer);

mount(() => (
  <>
    <Windows />
    <SettingsWindow />
  </>
));
