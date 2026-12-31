// The app with the example of a whole layout (../../extension-host/examples/columns).

import "./App.fixture";
import { install, load } from "../core/extensions/extension";
import columns from "../../extension-host/examples/columns/desktop";

void load().then(() => install({ id: "columns", title: "Columns", about: "", start: columns }));
