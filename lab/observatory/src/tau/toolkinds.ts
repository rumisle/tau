// What a tool run was doing, from its tool and, for a command, its text: the kinds the Tools view sums time by, and the
// program within a kind. Worked out from three days of tau's own tool calls (7,000, nine in ten of them bash): the first
// word of a command says little (`cd x && …`, `for i in …; do bgjob wait …`, `timeout 20 ssh …`), so a command is read
// for what it does as a whole. Waiting (sleeps, polling loops, `bgjob wait`) took two thirds of the tool time; reading
// and searching, the most calls and the most output, almost none of it.
import type { ToolSpan } from "@/tau/store";

export type ToolKind = "wait" | "build & test" | "remote" | "background job" | "run script" | "git" | "web" | "edit files" | "read & search" | "subagent" | "file tools" | "history" | "other";

/** The order the kinds are shown in, and a word on each */
export const KINDS: { kind: ToolKind; about: string }[] = [
	{ kind: "wait", about: "sleeps, polling loops, bgjob wait" },
	{ kind: "build & test", about: "cargo, npm, bun, make, pytest, test scripts" },
	{ kind: "remote", about: "commands over ssh" },
	{ kind: "background job", about: "bgjob start, log, ls" },
	{ kind: "run script", about: "uv run, node, python and the like" },
	{ kind: "git", about: "git, gh, worktrees" },
	{ kind: "web", about: "curl, wget" },
	{ kind: "edit files", about: "heredocs to files, sed -i, inline scripts" },
	{ kind: "read & search", about: "rg, sed -n, cat, ls and other readers" },
	{ kind: "subagent", about: "spawns and messages to subagents" },
	{ kind: "file tools", about: "read, write, edit" },
	{ kind: "history", about: "history_search, history_read" },
	{ kind: "other", about: "the rest" },
];

/** A command's parts at `&&`, `||`, `;`, `|` and new lines outside quotes, trimmed */
export function segments(command: string): string[] {
	const parts: string[] = [];
	let current = "";
	let quote: string | undefined;
	for (let index = 0; index < command.length; index++) {
		const char = command[index];
		if (quote !== undefined) {
			current += char;
			if (char === quote) quote = undefined;
			else if (char === "\\" && quote === '"') current += command[++index] ?? "";
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			current += char;
			continue;
		}
		if (char === "\\") {
			current += char + (command[++index] ?? "");
			continue;
		}
		const two = command.slice(index, index + 2);
		if (two === "&&" || two === "||") {
			parts.push(current);
			current = "";
			index++;
			continue;
		}
		if (char === ";" || char === "|" || char === "\n") {
			parts.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	parts.push(current);
	return parts.map((part) => part.trim()).filter(Boolean);
}

/** A segment without what only sets it up: env assignments, `timeout 20`, `sudo`, `time`, `nice`, `exec` */
function bare(segment: string): string {
	let text = segment;
	for (let round = 0; round < 6; round++) {
		const next = text
			.replace(/^(export\s+)?[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'[^']*'|\$\([^)]*\)|\S*)\s+/, "")
			.replace(/^(timeout|time|sudo|nice|exec|env|command)\s+((-\S+\s+(\S+\s+)?)*)(\d+[smh]?\s+)?/, "")
			.replace(/^[({]\s*/, "")
			// A loop's or a test's body: the command in it
			.replace(/^(do|then|else|elif|if|while|until|!)\s+/, "");
		if (next === text) break;
		text = next;
	}
	return text;
}

const READERS = new Set(["sed", "cat", "head", "tail", "rg", "grep", "ls", "wc", "find", "fd", "jq", "awk", "nl", "diff", "stat", "file", "tree", "echo", "printf", "cd", "true", "column", "sort", "uniq", "cut", "tr", "xxd", "readlink", "realpath", "basename", "dirname", "which", "type", "du", "df", "date", "pwd", "test", "[", "less", "bat", "xargs", "comm", "md5sum", "sha256sum", "base64", "od", "strings", "id", "hostname", "uname", "env", "printenv", "ps", "pgrep", "free", "uptime", "lsof", "ss", "nproc"]);
/** Programs whose second word says what they do */
const SUBCOMMANDS = new Set(["git", "npm", "bun", "uv", "cargo", "bgjob", "gh", "docker", "systemctl", "tau", "rex", "npx", "make", "journalctl", "tailscale", "wt", "go", "swift", "pnpm", "yarn", "kubectl", "brew", "apt", "dnf"]);
/** Segments that only set the stage */
const TRIVIAL = new Set(["cd", "export", "set", "true", "echo", "printf", "mkdir", "source", ".", "local", "unset", "trap", "pushd", "popd"]);

function head(segment: string): string {
	const words = bare(segment).split(/\s+/);
	const first = (words[0] ?? "").replace(/^.*\//, "");
	const second = words[1];
	if (first === "ssh") {
		// ssh's host: the first word not an option or an option's value
		const host = words.slice(1).find((word, index, all) => !word.startsWith("-") && !(index > 0 && /^-[oiplJFSEcmW]$/.test(all[index - 1] ?? "")));
		return host === undefined ? "ssh" : `ssh ${host.replace(/^.*@/, "")}`;
	}
	if (SUBCOMMANDS.has(first)) {
		// Its subcommand: past options and the values of those that take one (`git -C dir log`)
		let index = 1;
		while (index < words.length && words[index].startsWith("-")) index += /^-[Cc]$|^--(git-dir|work-tree|directory|prefix|manifest-path)$/.test(words[index]) ? 2 : 1;
		const sub = words[index];
		if (sub !== undefined && /^[a-z][\w-]*$/.test(sub)) return `${first} ${sub}`;
		return first;
	}
	if ((first === "python" || first === "python3" || first === "node" || first === "bun") && second !== undefined && !second.startsWith("-")) return `${first} ${second.replace(/^.*\//, "")}`;
	return first || segment.slice(0, 20);
}

/** The segment patterns of the kinds a segment can show: the program is the segment that made the kind */
const SEGMENT_KINDS: Partial<Record<ToolKind, RegExp>> = {
	"build & test": /\b(cargo (build|test|check|clippy|run|bench|nextest)|npm (test|run|ci|install)|bun (test|run|install|add)|pnpm |yarn |pytest|\bmake\b|\btsc\b|test\.sh|xcodebuild|vite build|go (build|test)|cmake|ninja|uv sync|pip install|swift (build|test))/,
	git: /^(git|gh|wt)\s/,
	web: /\b(curl|wget)\b/,
	"background job": /\bbgjob (start|log|ls|peek|kill|send)\b/,
	"run script": /\b(uv run|uvx|node|python3?|bun|npx|deno|ruby|perl)\b/,
};

/** A script a segment runs, by its file's name: `bench.py`, `test.sh` */
function scriptOf(segment: string): string | undefined {
	const file = bare(segment)
		.split(/\s+/)
		.find((word) => !word.startsWith("-") && /\.(py|ts|mts|js|mjs|cjs|sh|rb)$/.test(word.replace(/["']/g, "")));
	return file?.replace(/["']/g, "").replace(/^.*\//, "");
}

/** What a command does as a whole, the first that fits, in order */
export function commandKind(command: string): ToolKind {
	const c = command;
	if (/\bbgjob wait\b|\bsleep\s+\d|\bwhile\b[\s\S]*\bdo\b|\buntil\b[\s\S]*\bdo\b|inotifywait|\btail -f\b|\bwait\s*$/m.test(c)) return "wait";
	if (/\b(cargo (build|test|check|clippy|run|bench|nextest)|npm (test|run|ci|install)|bun (test|run|install|add)|pnpm |yarn |pytest|\bmake\b|\btsc\b|test\.sh|xcodebuild|vite build|go (build|test)|cmake|ninja|uv sync|pip install|swift (build|test))/.test(c)) return "build & test";
	if (/(^|[;&|(]\s*|\$\()\s*(timeout\s+\S+\s+)?(ssh|scp|rsync)\b/m.test(c)) return "remote";
	if (/\bbgjob (start|log|ls|peek|kill|send)\b/.test(c)) return "background job";
	if (/(cat|tee)\s*>>?\s*\S+\s*<<|python3? -\s*<<|uv run[^\n]*python3? -\s*<<|node\s+-\s*<<|\bsed -i\b|\bperl -pi|apply_patch|patch -p/.test(c)) return "edit files";
	if (/(^|[;&|(]\s*)(git|gh|wt)\s/m.test(c)) return "git";
	if (/\bcurl\b|\bwget\b/.test(c)) return "web";
	if (/\b(uv run|uvx|node|python3?|bun|npx|deno|ruby|perl)\b/.test(c)) return "run script";
	const parts = segments(c);
	if (parts.length > 0 && parts.every((part) => READERS.has(bare(part).split(/\s+/)[0]?.replace(/^.*\//, "") ?? ""))) return "read & search";
	return "other";
}

/** The program a command is about: its first segment that does more than set the stage */
export function commandProgram(command: string, kind: ToolKind): string {
	if (kind === "wait") {
		if (/\bbgjob wait\b/.test(command)) return /\b(for|while|until)\b/.test(command) ? "bgjob wait, in a loop" : "bgjob wait";
		if (/\b(while|until)\b[\s\S]*\bsleep\b/.test(command)) return "sleep, in a loop";
		if (/\bsleep\b/.test(command)) return "sleep";
		return "other waits";
	}
	const parts = segments(command).filter((part) => !TRIVIAL.has(bare(part).split(/\s+/)[0] ?? ""));
	if (kind === "remote") {
		const ssh = parts.find((part) => /\b(ssh|scp|rsync)\b/.test(part));
		if (ssh !== undefined) {
			const word = /\bscp\b/.test(ssh) ? "scp" : /\brsync\b/.test(ssh) ? "rsync" : head(ssh.slice(ssh.search(/\bssh\b/)));
			return word;
		}
	}
	if (kind === "edit files") {
		if (/(cat|tee)\s*>>?\s*\S+\s*<</.test(command)) return "heredoc to a file";
		if (/python3? -\s*<<|uv run[^\n]*python3? -\s*<</.test(command)) return "inline python";
		if (/\bsed -i\b/.test(command)) return "sed -i";
		return "other edits";
	}
	const pattern = SEGMENT_KINDS[kind];
	const made = pattern === undefined ? undefined : parts.find((part) => pattern.test(bare(part)));
	const main = made ?? (kind === "read & search" ? parts[0] : (parts.find((part) => !READERS.has(bare(part).split(/\s+/)[0] ?? "")) ?? parts[0]));
	if (main === undefined) return "(empty)";
	// A script by its name, but cargo test, npm run and their kind by their subcommand
	const program = head(main);
	const script = kind === "build & test" || kind === "run script" || kind === "background job" || kind === "other" ? scriptOf(main) : undefined;
	return script !== undefined && !/^(cargo|npm|pnpm|yarn|make|go|swift|git|gh)\b/.test(program) ? script : program;
}

/** A tool run's kind and program: a command's by its text, another tool's by its name */
export function classify(tool: ToolSpan): { kind: ToolKind; program: string } {
	if (tool.name === "bash" && tool.command !== undefined) {
		const kind = commandKind(tool.command);
		return { kind, program: commandProgram(tool.command, kind) };
	}
	if (tool.name === "subagent") return { kind: "subagent", program: `subagent ${tool.target?.action ?? ""}`.trim() };
	if (tool.name === "read" || tool.name === "write" || tool.name === "edit") return { kind: "file tools", program: tool.name };
	if (tool.name.startsWith("history")) return { kind: "history", program: tool.name };
	return { kind: "other", program: tool.name };
}
