import { part } from "tau";
import type { Model, ModelKey } from "tau/models";

/** Every model there is, to pick one. */
export const ModelList = part<{ value?: ModelKey; onPick: (model: Model) => void }>("models.list");
