import type { Json, State } from "./contract.ts";

const isObject = (x: Json | undefined): x is State => typeof x === "object" && x !== null && !Array.isArray(x);
/** Changes `into` by a JSON Merge Patch. The page has the same (bridge.ts). */
export function merge(into: State, patch: State): void {
	for (const [key, value] of Object.entries(patch)) {
		if (key === "__proto__") continue;
		if (value === null) delete into[key];
		else if (isObject(value)) {
			if (!Object.hasOwn(into, key) || !isObject(into[key])) into[key] = {};
			merge(into[key] as State, value);
		} else into[key] = value;
	}
}
