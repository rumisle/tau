// The observatory: panes over one tau server's live state, read only. On a wide screen the panes sit side by side,
// resizable; on a phone, one at a time under tabs. A new pane is a new component added to both.
import { useEffect, useState, useSyncExternalStore } from "react";
import { RequestsPane } from "@/components/RequestsPane";
import { RunningPane } from "@/components/RunningPane";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { cn } from "@/lib/utils";
import { formatCost } from "@/tau/format";
import { observatory, readConfig, saveConfig, type Snapshot } from "@/tau/store";

const WIDE = "(min-width: 768px)";

function useMediaQuery(query: string): boolean {
	const [matches, setMatches] = useState(() => matchMedia(query).matches);
	useEffect(() => {
		const list = matchMedia(query);
		const update = () => setMatches(list.matches);
		list.addEventListener("change", update);
		return () => list.removeEventListener("change", update);
	}, [query]);
	return matches;
}

function StatusDot({ status }: { status: Snapshot["status"] }) {
	const tone = status === "open" ? "bg-emerald-500" : status === "connecting" ? "bg-amber-500 animate-pulse" : "bg-red-500";
	return <span className={cn("inline-block size-2 rounded-full", tone)} />;
}

function Header({ snapshot }: { snapshot: Snapshot }) {
	const working = [...snapshot.dialogs.values()].filter((dialog) => dialog.busy).length;
	const since = Date.now() - 3600_000;
	const lastHour = snapshot.requests.filter((request) => !request.running && request.at >= since);
	const cost = lastHour.reduce((sum, request) => sum + (request.usage?.cost?.total ?? 0), 0);
	return (
		<header className="flex h-12 shrink-0 items-center gap-3 border-b px-4 whitespace-nowrap">
			<span className="text-[15px] font-semibold tracking-tight">τ observatory</span>
			<span className="flex min-w-0 items-center gap-2 font-mono text-xs text-muted-foreground">
				<StatusDot status={snapshot.status} />
				<span className="hidden truncate sm:inline">{snapshot.server}</span>
			</span>
			<span className="ml-auto flex gap-4 font-mono text-xs text-muted-foreground">
				<span>
					<span className="text-foreground">{working}</span> working
				</span>
				<span className="hidden sm:inline">
					<span className="text-foreground">{lastHour.length}</span> calls · <span className="text-foreground">{formatCost(cost)}</span> last hour
				</span>
			</span>
		</header>
	);
}

function Connect() {
	const [server, setServer] = useState(localStorage.getItem("tau.server") ?? "");
	const [token, setToken] = useState("");
	return (
		<form
			className="mx-auto mt-24 flex w-full max-w-sm flex-col gap-3 px-4"
			onSubmit={(event) => {
				event.preventDefault();
				saveConfig({ server, token });
				location.reload();
			}}
		>
			<h1 className="text-lg font-semibold">τ observatory</h1>
			<p className="text-sm text-muted-foreground">A tau server's WebSocket address and token. The observatory only reads.</p>
			<input className="h-9 rounded-md border bg-background px-3 font-mono text-sm" placeholder="wss://host/socket" value={server} onChange={(event) => setServer(event.target.value)} />
			<input className="h-9 rounded-md border bg-background px-3 font-mono text-sm" placeholder="token" type="password" value={token} onChange={(event) => setToken(event.target.value)} />
			<button className="h-9 rounded-md bg-foreground text-sm font-medium text-background" type="submit">
				Connect
			</button>
		</form>
	);
}

const PANES = [
	{ id: "working", title: "Working", render: (snapshot: Snapshot) => <RunningPane dialogs={snapshot.dialogs} doing={snapshot.doing} /> },
	{ id: "requests", title: "Requests", render: (snapshot: Snapshot) => <RequestsPane requests={snapshot.requests} dialogs={snapshot.dialogs} /> },
];

export default function App() {
	const [config] = useState(readConfig);
	useEffect(() => {
		if (config !== undefined) observatory.start(config);
	}, [config]);
	const snapshot = useSyncExternalStore(observatory.subscribe, observatory.getSnapshot);
	const isWide = useMediaQuery(WIDE);
	const [tab, setTab] = useState(PANES[1].id);

	if (config === undefined) return <Connect />;
	return (
		<div className="flex h-dvh flex-col bg-background text-foreground">
			<Header snapshot={snapshot} />
			{isWide ? (
				<ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
					<ResizablePanel defaultSize="30%" minSize="18%">
						{PANES[0].render(snapshot)}
					</ResizablePanel>
					<ResizableHandle />
					<ResizablePanel minSize="30%">{PANES[1].render(snapshot)}</ResizablePanel>
				</ResizablePanelGroup>
			) : (
				<>
					<nav className="flex shrink-0 gap-1 border-b px-2">
						{PANES.map((pane) => (
							<button
								key={pane.id}
								type="button"
								onClick={() => setTab(pane.id)}
								className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === pane.id ? "border-foreground font-medium" : "border-transparent text-muted-foreground")}
							>
								{pane.title}
							</button>
						))}
					</nav>
					<main className="min-h-0 flex-1">{PANES.find((pane) => pane.id === tab)!.render(snapshot)}</main>
				</>
			)}
		</div>
	);
}
