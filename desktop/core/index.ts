// What an extension imports as "tau".

export { failed, say } from "./ui/notice";
export { isList, isObject, isText, stored } from "./stored";
export { type Command, commandNamed, commands, covers, hasCommand, hintFor, keysFor, known, listed, type Listing, listings, recording, runCommand } from "./commands";
export { type Method, method, type Page, type Part, part, type Slot, slot, type Value, value, type Way } from "./contract";
export { all, extension, read, type Tau } from "./extensions/extension";
export { call } from "./extensions/remote";
export { closePopup, openPopup, popup, popupIn } from "./ui/popup";
export { focusedWindows, idle, isHere, isPresent } from "./windows/presence";
export { openSettings } from "./settings/places";
export { reading, type Server, server, tell, trouble } from "./server/server";
export { type SettingsGroup, settingsGroups, type SettingsPage, settingsPages } from "./settings/settings";
export { type PageKind, pages } from "./windows/page";
export type { Dragged } from "./windows/state";
export { type SetupStep, setupSteps } from "./windows/setup";
export { checkForUpdates, relaunch, updateReady } from "./updates";
export { current, frontWindow, open, over, type Shell, shells } from "./windows/window";
