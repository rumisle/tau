import { method, value } from "tau";

export interface Item {
  id: string;
  text: string;
}
export const items = value<Item[]>("shopping.items");
export const add = method<{ text: string }>("shopping.add");
export const remove = method<{ id: string }>("shopping.remove");
