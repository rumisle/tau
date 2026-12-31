// What extensions import, for those built apart from the app: they find the app's own modules here (host/build.ts).

import * as client from "./client";
import * as tau from "./index";
import * as lines from "./lines";
import * as match from "./match";
import * as menu from "./menu";
import * as models from "./models";
import * as transcript from "./transcript";
import * as ui from "./ui";
import * as workspace from "./panes";
import * as look from "../base/look";
import * as settings from "./preferences";
import * as search from "../base/server/search";
import * as theme from "./theme";
import * as tree from "../base/tree";

export const shared = { tau, "tau/client": client, "tau/lines": lines, "tau/look": look, "tau/match": match, "tau/menu": menu, "tau/models": models, "tau/search": search, "tau/settings": settings, "tau/theme": theme, "tau/transcript": transcript, "tau/tree": tree, "tau/ui": ui, "tau/workspace": workspace };
