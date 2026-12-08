// A time that counts up from `since`, updated as often as it shows a change: every tenth of a second while it shows
// tenths (under 10 s), every second after.
import { useEffect, useState } from "react";
import { formatDuration } from "@/tau/format";

const TENTHS_UNTIL_MS = 10_000;

export function Elapsed({ since }: { since: number }) {
	const [now, setNow] = useState(() => Date.now());
	const elapsed = now - since;
	const interval = elapsed < TENTHS_UNTIL_MS ? 100 : 1000;
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), interval);
		return () => clearInterval(timer);
	}, [interval]);
	return <>{formatDuration(Math.max(0, elapsed))}</>;
}
