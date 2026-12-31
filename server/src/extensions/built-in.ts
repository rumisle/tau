// The server halves of the extensions that come with tau, by folder. Named here so that a release has them in its bundle.
import type { Start } from "./api.ts";

export const BUILT_IN_HALVES: Record<string, () => Promise<{ default: Start }>> = {
	subagents: () => import("../../../extensions/subagents/server.ts"),
	widgets: () => import("../../../extensions/widgets/server.ts"),
};
