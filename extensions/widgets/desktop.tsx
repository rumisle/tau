import { extension, listings, open, pages, read } from "tau";
import { toolCards, toolLooks } from "extensions/chat";
import { Card } from "./Card";
import { widgetPage, widgets } from "./contract";
import { Versions, WidgetPage } from "./WidgetPage";

export default extension((tau) => {
  tau.add(pages, {
    kind: "widget",
    title: (id) => read(widgets)?.find((x) => x.id === id)?.name,
    icon: () => "layers",
    stays: true,
    Doing: (props) => <Versions page={props.page} />,
    Draw: (props) => <WidgetPage page={props.page} pane={props.pane} />,
  });
  tau.add(toolLooks, { tool: "widget", name: "Widget", icon: "layers", words: true });
  tau.add(toolCards, { tool: "widget", when: ({ action }) => action === "write" || action === "edit", Draw: (props) => <Card call={props.call} /> });
  tau.add(listings, { label: "Widgets", items: () => (read(widgets) ?? []).map((x) => ({ title: x.name, icon: "layers" as const, run: () => open(widgetPage(x.id), "beside") })).reverse() });
});
