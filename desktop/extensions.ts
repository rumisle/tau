// Written by scripts/check.mjs from the folders in ../extensions.
import accounts from "../extensions/accounts/desktop";
import accountsAbout from "../extensions/accounts/extension.json";
import chat from "../extensions/chat/desktop";
import chatAbout from "../extensions/chat/extension.json";
import panes from "../extensions/panes/desktop";
import panesAbout from "../extensions/panes/extension.json";
import tabs from "../extensions/tabs/desktop";
import tabsAbout from "../extensions/tabs/extension.json";
import activity from "../extensions/activity/desktop";
import activityAbout from "../extensions/activity/extension.json";
import appearance from "../extensions/appearance/desktop";
import appearanceAbout from "../extensions/appearance/extension.json";
import chatList from "../extensions/chat-list/desktop";
import chatListAbout from "../extensions/chat-list/extension.json";
import context from "../extensions/context/desktop";
import contextAbout from "../extensions/context/extension.json";
import models from "../extensions/models/desktop";
import modelsAbout from "../extensions/models/extension.json";
import memory from "../extensions/memory/desktop";
import memoryAbout from "../extensions/memory/extension.json";
import menuBar from "../extensions/menu-bar/desktop";
import menuBarAbout from "../extensions/menu-bar/extension.json";
import notifications from "../extensions/notifications/desktop";
import notificationsAbout from "../extensions/notifications/extension.json";
import oneChat from "../extensions/one-chat/desktop";
import oneChatAbout from "../extensions/one-chat/extension.json";
import palette from "../extensions/palette/desktop";
import paletteAbout from "../extensions/palette/extension.json";
import search from "../extensions/search/desktop";
import searchAbout from "../extensions/search/extension.json";
import subagents from "../extensions/subagents/desktop";
import subagentsAbout from "../extensions/subagents/extension.json";
import timers from "../extensions/timers/desktop";
import timersAbout from "../extensions/timers/extension.json";
import updates from "../extensions/updates/desktop";
import updatesAbout from "../extensions/updates/extension.json";
import usage from "../extensions/usage/desktop";
import usageAbout from "../extensions/usage/extension.json";
import widgets from "../extensions/widgets/desktop";
import widgetsAbout from "../extensions/widgets/extension.json";
import type { Extension } from "./core/extensions/extension";

export const EXTENSIONS: Extension[] = [
  { id: "accounts", ...accountsAbout, start: accounts },
  { id: "chat", ...chatAbout, start: chat },
  { id: "panes", ...panesAbout, start: panes },
  { id: "tabs", ...tabsAbout, start: tabs },
  { id: "activity", ...activityAbout, start: activity },
  { id: "appearance", ...appearanceAbout, start: appearance },
  { id: "chat-list", ...chatListAbout, start: chatList },
  { id: "context", ...contextAbout, start: context },
  { id: "models", ...modelsAbout, start: models },
  { id: "memory", ...memoryAbout, start: memory },
  { id: "menu-bar", ...menuBarAbout, start: menuBar },
  { id: "notifications", ...notificationsAbout, start: notifications },
  { id: "one-chat", ...oneChatAbout, start: oneChat },
  { id: "palette", ...paletteAbout, start: palette },
  { id: "search", ...searchAbout, start: search },
  { id: "subagents", ...subagentsAbout, start: subagents },
  { id: "timers", ...timersAbout, start: timers },
  { id: "updates", ...updatesAbout, start: updates },
  { id: "usage", ...usageAbout, start: usage },
  { id: "widgets", ...widgetsAbout, start: widgets },
];
