import { effect } from "nsh";
import { Menu } from "nsh/desktop";
import { extension } from "tau";
import { MOD_KEY } from "tau/ui";
import { dockMenu, menuBar } from "./menu";

export default extension(() => {
  // Elsewhere there is no such bar.
  if (MOD_KEY !== "Meta") return;
  effect(() => Menu.setApplicationMenu(menuBar()));
  effect(() => Menu.setDockMenu(dockMenu()));
});
