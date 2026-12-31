// What an extension imports as "tau".

export { failed, say } from "../base/notice";
export { isList, isObject, isText, stored } from "./stored";
export { type Command, commandNamed, commands, covers, hasCommand, hintFor, keysFor, known, listed, type Listing, listings, recording, runCommand } from "./commands";
export { type Method, method, type Page, type Part, part, type Slot, slot, type Value, value, type Way } from "./contract";
export { all, extension, read, type Tau } from "./extension";
export { call } from "./remote";
export { closePopup, openPopup, popup, popupIn } from "./popup";
export { focusedWindows, idle, isHere, isPresent } from "./presence";
export { openSettings } from "./places";
export { reading, type Server, server, tell, trouble } from "./server";
export { type SettingsGroup, settingsGroups, type SettingsPage, settingsPages } from "./settings";
export { type PageKind, pages } from "./page";
export type { Dragged } from "./state";
export { type SetupStep, setupSteps } from "./setup";
export { checkForUpdates, relaunch, updateReady } from "./updates";
export { current, frontWindow, open, over, type Shell, shells } from "./window";
