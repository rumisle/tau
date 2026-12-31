// What differs between the systems the app runs on.

import { platform } from "nsh";

/** Tests that open no app run as on a phone of Apple's. */
export const MAC = platform.os === "macos" || platform.os === "ios";
export const WINDOWS = platform.os === "windows";

export const THIS_COMPUTER = MAC ? "This Mac" : "This Computer";
export const SHOW_FILE = MAC ? "Show in Finder" : WINDOWS ? "Show in File Explorer" : "Show in Folder";
export const SYSTEM_SETTINGS = MAC ? "System Settings" : WINDOWS ? "Windows Settings" : "the system's settings";
export const NOTIFICATION_SETTINGS = MAC ? "x-apple.systempreferences:com.apple.Notifications-Settings.extension" : "ms-settings:notifications";
/** What a release is installed from. */
export const INSTALLER = WINDOWS ? "tau-setup.exe" : "tau.dmg";
/** The key that `mod` is in a shortcut, as key events name it. */
export const MOD_KEY = MAC ? "Meta" : "Control";
