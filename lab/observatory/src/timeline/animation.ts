// Ported from Perfetto's ui/src/frontend/animation.ts (https://github.com/google/perfetto), Copyright (C) 2018 The
// Android Open Source Project, under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0).
// Changed: its own requestAnimationFrame in place of Perfetto's raf scheduler.

/** Calls `onStep` every frame, with the time since it started, until its duration is over or it is stopped */
export class Animation {
	#startMs = 0;
	#endMs = 0;
	#frame: number | undefined;
	readonly #onStep: (sinceStartMs: number) => void;

	constructor(onStep: (sinceStartMs: number) => void) {
		this.#onStep = onStep;
	}

	/** Starts it, or, while it runs, makes it last `durationMs` from now */
	start(durationMs: number) {
		const now = performance.now();
		if (now <= this.#endMs) {
			this.#endMs = now + durationMs;
			return;
		}
		this.#startMs = now;
		this.#endMs = now + durationMs;
		this.#frame ??= requestAnimationFrame(this.#tick);
	}

	stop() {
		this.#endMs = 0;
		if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
		this.#frame = undefined;
	}

	#tick = (now: number) => {
		this.#frame = undefined;
		if (now >= this.#endMs) return;
		this.#onStep(Math.max(Math.round(now - this.#startMs), 0));
		if (this.#endMs > 0) this.#frame ??= requestAnimationFrame(this.#tick);
	};
}
