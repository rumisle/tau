// How the user's search ranks conversations (docs/search.md, src/search/index.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { type IndexEntry, Kind, SearchIndex, type TextLoader } from "../src/search/index.ts";

const dir = mkdtempSync(join(tmpdir(), "tau-search-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15, 12);

describe("search ranking", () => {
	test("recency is the matching part's, not the chat's: an old match in a chat active today ranks below a new one", async () => {
		const index = new SearchIndex(join(dir, "recency.search.db"));
		const texts = new Map<string, string>();
		const entry = (conversationId: number, entryId: number, daysAgo: number, text: string): IndexEntry => {
			texts.set(`${conversationId}/${entryId}`, text);
			return { conversationId, entryId, time: NOW - daysAgo * DAY, parts: [{ kind: Kind.user, text, idx: 0 }] };
		};
		const load: TextLoader = async (conversationId, entryId) => texts.get(`${conversationId}/${entryId}`);
		// Other chats, so the word is rare and bm25 tells the matches apart.
		index.add(Array.from({ length: 20 }, (_, i) => entry(10 + i, 1, 30, `notes on the garden and the weather, day ${i}`)));
		// Chat 1: a short match three weeks ago (bm25 favors it), and active an hour ago about something else.
		index.add([entry(1, 1, 21, "they proposed taxing the labs"), entry(1, 2, 0.04, "what about the cat")]);
		// Chat 2: a longer match yesterday, the chat quiet since.
		index.add([entry(2, 1, 1, "I would not play those games right now, I know they are emotionally taxing")]);

		const result = await index.search("taxing", load, { now: NOW });
		assert.deepEqual(
			result.results.map((each) => each.conversationId),
			[2, 1],
		);
		// With both matches equally new, the shorter one wins, as bm25 has it.
		const same = await index.search("taxing", load, { now: NOW + 365 * DAY });
		assert.deepEqual(
			same.results.map((each) => each.conversationId),
			[1, 2],
		);
		index.close();
	});
});
