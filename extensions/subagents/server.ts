import { durableExtensions, extension, forked, subagentsOf } from "tau/server";
import { DEEPEST, depth, setDepth } from "./contract.ts";
import { makeSubagentCopies, subagentCopies, SubagentFailures, Subagents, tellMissed, withReports, withTool } from "./subagent.server.ts";

export default extension((tau) => {
	const limit = tau.keep("depth", 2);
	tau.provide(depth, () => limit());
	tau.handle(setDepth, async (n) => {
		if (!Number.isInteger(n) || n < 1 || n > DEEPEST) throw new Error(`subagentDepth must be 1 to ${DEEPEST}`);
		await limit.change(() => n);
	});

	tau.add(durableExtensions, withTool(limit));
	tau.add(durableExtensions, withReports);
	// A fork takes them along, as they were at that point.
	tau.add(forked, async (source, before, context) => {
		const copies = await subagentCopies(tau.harness, source, before, context);
		return (tx, fork) => makeSubagentCopies(tx, fork, copies, 1, limit());
	});
	tau.add(subagentsOf, async (chat, context) => Object.entries((await tau.harness.snapshot(Subagents, chat, context))?.agents ?? {}).map(([name, agent]) => ({ name, chat: agent.conversationId })));

	const failures = new SubagentFailures(tau.harness);
	// Subagents go on while this is off, and what they answered is told when it is on again.
	const offSince = tau.keep("offSince", 0);
	void tau.ready
		.then(async () => {
			await failures.sweep();
			if (offSince() === 0) return;
			await tellMissed(tau.harness, offSince());
			await offSince.change(() => 0);
		})
		.catch((error) => console.error("[tau] subagents not checked:", error));
	tau.cleanup((off) => {
		failures.close();
		if (off) void offSince.change(() => Date.now());
	});
});
