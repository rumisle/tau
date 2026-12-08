// The colors that tell calls and chats apart: a number's color per call, given in turn so neighbours differ, the
// highlight of a call that just finished in the same hue, and a dot per chat.
import { cn } from "@/lib/utils";
import type { Request } from "@/tau/store";

/**
 * The numbers' colors, so a call can be followed by eye as new ones push it down: hues far apart, given in turn as
 * calls come, so a call and the next always differ. No reds, yellows or greens, which mean failure, warning and success.
 */
export const NUMBER_COLORS = ["text-sky-600 dark:text-sky-400", "text-pink-600 dark:text-pink-400", "text-teal-600 dark:text-teal-400", "text-violet-600 dark:text-violet-400"];
/** The same hues for the highlight of a call that just finished (index.css) */
const DONE_COLORS = ["done-sky", "done-pink", "done-teal", "done-violet"];

export function doneClass(request: Request): string | false {
	return justDone(request) && cn("just-done", request.entryId !== undefined && DONE_COLORS[numberColors.get(request.entryId) ?? 0]);
}
const numberColors = new Map<number, number>();

/** Gives the calls not colored yet the color after the one before them, oldest first */
export function colorNumbers(requests: Request[]) {
	let previous = -1;
	for (let index = requests.length - 1; index >= 0; index--) {
		const id = requests[index].entryId;
		if (id === undefined) continue;
		let color = numberColors.get(id);
		if (color === undefined) {
			color = (previous + 1) % NUMBER_COLORS.length;
			numberColors.set(id, color);
		}
		previous = color;
	}
}

/** The chats' dots: a color per chat, given in turn as chats show up, of the same far-apart cool hues */
const CHAT_COLORS = ["bg-sky-500", "bg-fuchsia-500", "bg-indigo-500", "bg-cyan-500", "bg-pink-500", "bg-violet-500", "bg-blue-400", "bg-purple-400"];
/** The same, light: a chat's calls on the timeline while they waited for the first token */
const CHAT_LIGHT_COLORS = ["bg-sky-500/30", "bg-fuchsia-500/30", "bg-indigo-500/30", "bg-cyan-500/30", "bg-pink-500/30", "bg-violet-500/30", "bg-blue-400/30", "bg-purple-400/30"];
const chatColors = new Map<number, number>();

function chatIndex(conversationId: number): number {
	let index = chatColors.get(conversationId);
	if (index === undefined) {
		index = chatColors.size % CHAT_COLORS.length;
		chatColors.set(conversationId, index);
	}
	return index;
}

export function chatColor(conversationId: number): string {
	return CHAT_COLORS[chatIndex(conversationId)];
}

/** A chat's calls on the timeline in its dot's hue: solid while they wrote, light while they waited */
export function chatBarColors(conversationId: number): { solid: string; light: string } {
	const index = chatIndex(conversationId);
	return { solid: CHAT_COLORS[index], light: CHAT_LIGHT_COLORS[index] };
}

export function ChatDot({ conversationId }: { conversationId: number }) {
	return <span className={cn("mr-2 inline-block size-1.5 shrink-0 translate-y-[-1px] rounded-full", chatColor(conversationId))} />;
}

/** How long a call that just finished stays highlighted */
const JUST_DONE_MS = 4000;

export function justDone(request: Request): boolean {
	return request.doneAt !== undefined && Date.now() - request.doneAt < JUST_DONE_MS;
}

/** A colored number's color; the first one for a call without a number yet */
export function numberColor(entryId: number | undefined): string {
	return NUMBER_COLORS[entryId === undefined ? 0 : (numberColors.get(entryId) ?? 0)];
}


/** The chats' colors as the canvas takes them: the dots' Tailwind colors (sky-500, fuchsia-500, ...) */
const CHAT_HEX = ["#0ea5e9", "#d946ef", "#6366f1", "#06b6d4", "#ec4899", "#8b5cf6", "#60a5fa", "#c084fc"];

export function chatHex(conversationId: number): string {
	return CHAT_HEX[chatIndex(conversationId)];
}
