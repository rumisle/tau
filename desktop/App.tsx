import "./core/updates";
import { mount } from "nsh";
import { loadShortcuts, nameShortcuts } from "./core/commands";
import { startDelivered } from "./core/delivered";
import { load, ship, startAll } from "./core/extension";
import { SettingsWindow } from "./core/settings";
import { loadSetup } from "./core/setup";
import { followModels } from "./core/models";
import { followValues } from "./core/remote";
import { loadServer } from "./core/server";
import { loadWorkspace } from "./core/keep";
import { followTitles } from "./core/page";
import { loadShell, Windows } from "./core/window";
import { EXTENSIONS } from "./extensions";

Promise.all([load(), loadShortcuts(), loadSetup()]).then(loadShell).then(() => ship(...EXTENSIONS)).then(startDelivered).catch(console.error).then(startAll).then(nameShortcuts).then(followValues).then(followModels).then(loadWorkspace).then(followTitles).then(loadServer);

mount(() => (
  <>
    <Windows />
    <SettingsWindow />
  </>
));
