// What extensions import, for those built apart from the app: they find the app's own modules here (extension-host/build.ts).

import * as client from "../server/client";
import * as tau from "../index";
import * as lines from "../ui/lines";
import * as match from "../ui/match";
import * as menu from "../ui/menu";
import * as models from "../server/models";
import * as transcript from "../transcript";
import * as ui from "../ui/controls";
import * as workspace from "../windows";
import * as look from "../ui/look";
import * as settings from "../settings";
import * as search from "../server/search";
import * as theme from "../ui/theme";
import * as tree from "../windows/tree";

export const shared = { tau, "tau/client": client, "tau/lines": lines, "tau/look": look, "tau/match": match, "tau/menu": menu, "tau/models": models, "tau/search": search, "tau/settings": settings, "tau/theme": theme, "tau/transcript": transcript, "tau/tree": tree, "tau/ui": ui, "tau/workspace": workspace };
