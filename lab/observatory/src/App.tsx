// The observatory: panes over one tau server's live state, read only. On a wide screen the panes sit side by side,
// resizable; on a phone, one at a time under tabs, the requests' timeline a tab of its own. A new pane is a new component
// added to both.
import { useEffect, useState, useSyncExternalStore } from "react";
import { RequestsPane, type View } from "@/components/RequestsPane";
import { RunningPane } from "@/components/RunningPane";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { cn } from "@/lib/utils";
import { type Config, loadConfig, observatory, saveConfig, servedByTau, type Snapshot } from "@/tau/store";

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

/** tau's τ, from its icon, in the text's color */
function Logo() {
	return (
		<svg viewBox="0 0 24 24" className="size-[18px]" aria-hidden="true">
			<path d="M3.2 10Q3.9 6.7 7 6.6L20.6 6.6M12.6 6.6L11.9 15.2Q11.5 19.7 16.6 19.4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

function Header({ snapshot }: { snapshot: Snapshot }) {
	return (
		<header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 whitespace-nowrap">
			<Logo />
			<span className="text-[15px] font-semibold tracking-tight">observatory</span>
			<span className="ml-1">
				<StatusDot status={snapshot.status} />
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
				void saveConfig({ server, token }).then(() => location.reload());
			}}
		>
			<h1 className="flex items-center gap-2 text-lg font-semibold">
				<Logo />
				observatory
			</h1>
			{servedByTau ? (
				<p className="text-sm text-muted-foreground">
					This server's token, as <a className="underline underline-offset-2" href="/">tau's web app</a> takes it: signed in to one, signed in to both. The observatory only reads.
				</p>
			) : (
				<>
					<p className="text-sm text-muted-foreground">A tau server's WebSocket address and token. The observatory only reads.</p>
					<input className="h-9 rounded-md border bg-background px-3 font-mono text-sm" placeholder="wss://host/socket" value={server} onChange={(event) => setServer(event.target.value)} />
				</>
			)}
			<input className="h-9 rounded-md border bg-background px-3 font-mono text-sm" placeholder="token" type="password" value={token} onChange={(event) => setToken(event.target.value)} />
			<button className="h-9 rounded-md bg-foreground text-sm font-medium text-background" type="submit">
				Connect
			</button>
		</form>
	);
}

function requestsPane(snapshot: Snapshot, phone: boolean, view?: View, active?: boolean) {
	return (
		<RequestsPane
			key={view}
			tools={snapshot.tools}
			reports={snapshot.reports}
			completeSince={snapshot.completeSince}
			requests={snapshot.requests}
			dialogs={snapshot.dialogs}
			serverPrefix={snapshot.serverPrefix}
			hasOlder={snapshot.hasOlder}
			loadingOlder={snapshot.loadingOlder}
			phone={phone}
			view={view}
			active={active}
			focus={snapshot.focus}
		/>
	);
}

const PANES = [
	{ id: "working", title: "Working", render: (snapshot: Snapshot, _phone: boolean, _active?: boolean) => <RunningPane dialogs={snapshot.dialogs} doing={snapshot.doing} requests={snapshot.requests} tools={snapshot.tools} /> },
	{ id: "requests", title: "Requests", render: (snapshot: Snapshot, phone: boolean, _active?: boolean) => requestsPane(snapshot, phone) },
];

/** On a phone, a tab each: the requests' list and their timeline are tabs of their own, not a switch in the pane */
const PHONE_TABS = [
	PANES[0],
	{ id: "requests", title: "Requests", render: (snapshot: Snapshot, _phone: boolean, active?: boolean) => requestsPane(snapshot, true, "list", active) },
	{ id: "timeline", title: "Timeline", render: (snapshot: Snapshot, _phone: boolean, active?: boolean) => requestsPane(snapshot, true, "timeline", active) },
	{ id: "tools", title: "Tools", render: (snapshot: Snapshot, _phone: boolean, active?: boolean) => requestsPane(snapshot, true, "tools", active) },
];

export default function App() {
	// Read once: undefined while it is read, null when there is none
	const [config, setConfig] = useState<Config | null | undefined>(undefined);
	useEffect(() => {
		void loadConfig().then((loaded) => setConfig(loaded ?? null));
		// A `#token=` link opened on this page: read again
		const onHash = () => location.hash.includes("token=") && location.reload();
		window.addEventListener("hashchange", onHash);
		return () => window.removeEventListener("hashchange", onHash);
	}, []);
	useEffect(() => {
		if (config) observatory.start(config);
	}, [config]);
	const snapshot = useSyncExternalStore(observatory.subscribe, observatory.getSnapshot);
	const isWide = useMediaQuery(WIDE);
	const [tab, setTab] = useState(PANES[1].id);
	// An alert's call, asked for from Working: on a phone, the Requests tab shows it
	const focusAt = snapshot.focus?.at;
	useEffect(() => {
		if (focusAt !== undefined && !isWide) setTab("requests");
	}, [focusAt, isWide]);

	if (config === undefined) return null;
	if (config === null) return <Connect />;
	return (
		<div className="flex h-dvh flex-col bg-background text-foreground">
			<Header snapshot={snapshot} />
			{isWide ? (
				<ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
					<ResizablePanel defaultSize="26%" minSize="18%">
						{PANES[0].render(snapshot, false)}
					</ResizablePanel>
					<ResizableHandle />
					<ResizablePanel minSize="30%">{PANES[1].render(snapshot, false)}</ResizablePanel>
				</ResizablePanelGroup>
			) : (
				<>
					<nav className="flex shrink-0 gap-1 border-b px-2">
						{PHONE_TABS.map((pane) => (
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
					<main className="relative min-h-0 flex-1">
						{/* Every tab stays, the others hidden in place, so each keeps its scroll and its view */}
						{PHONE_TABS.map((pane) => (
							<div key={pane.id} className={cn("absolute inset-0", pane.id !== tab && "invisible pointer-events-none")}>
								{pane.render(snapshot, true, pane.id === tab)}
							</div>
						))}
					</main>
				</>
			)}
		</div>
	);
}
