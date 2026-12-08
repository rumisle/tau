// Ported from Perfetto's ui/src/core_plugins/dev.perfetto.Timeline/wasd_navigation_handler.ts
// (https://github.com/google/perfetto), Copyright (C) 2018 The Android Open Source Project, under the Apache License,
// Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Changed: keys by `KeyboardEvent.code` (W, A, S, D) without
// Perfetto's keyboard layout mapping; zooms about the middle when the pointer is not over the element; a callback for
// whether keys apply (the timeline is shown).
import { Animation } from "./animation";

// When first starting to pan or zoom, move at least this many units.
const INITIAL_PAN_STEP_PX = 50;
const INITIAL_ZOOM_STEP = 0.1;

// The snappiness (spring constant) of pan and zoom animations [0..1].
const SNAP_FACTOR = 0.4;

// How much the velocity of a pan or zoom animation increases per millisecond.
const ACCELERATION_PER_MS = 1 / 50;

// The default duration of a pan or zoom animation. The animation may run longer if the user keeps holding the
// respective button down or shorter if the button is released. This value so chosen so that it is longer than the
// typical key repeat timeout to avoid breaks in the animation.
const DEFAULT_ANIMATION_DURATION = 700;

// The minimum number of units to pan or zoom per frame (before the ACCELERATION_PER_MS multiplier is applied).
const ZOOM_RATIO_PER_FRAME = 0.008;
const KEYBOARD_PAN_PX_PER_FRAME = 8;

function keyToPan(event: KeyboardEvent): -1 | 0 | 1 {
	if (event.code === "KeyA") return -1;
	if (event.code === "KeyD") return 1;
	return 0;
}

function keyToZoom(event: KeyboardEvent): -1 | 0 | 1 {
	if (event.code === "KeyW") return 1;
	if (event.code === "KeyS") return -1;
	return 0;
}

function isEditable(target: EventTarget | null): boolean {
	return target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);
}

/** Horizontal pan and zoom with WASD, as Perfetto's: a spring that accelerates while a key is held */
export class KeyboardNavigation {
	#mouseX: number | null = null;
	#panning: -1 | 0 | 1 = 0;
	#panOffsetPx = 0;
	#targetPanOffsetPx = 0;
	#zooming: -1 | 0 | 1 = 0;
	#zoomRatio = 0;
	#targetZoomRatio = 0;
	readonly #panAnimation = new Animation((ms) => this.#onPanStep(ms));
	readonly #zoomAnimation = new Animation((ms) => this.#onZoomStep(ms));
	readonly #element: HTMLElement;
	readonly #onPanned: (movedPx: number) => void;
	readonly #onZoomed: (zoomPositionPx: number, zoomRatio: number) => void;
	readonly #enabled: () => boolean;

	constructor(options: { element: HTMLElement; onPanned: (movedPx: number) => void; onZoomed: (zoomPositionPx: number, zoomRatio: number) => void; enabled: () => boolean }) {
		this.#element = options.element;
		this.#onPanned = options.onPanned;
		this.#onZoomed = options.onZoomed;
		this.#enabled = options.enabled;
		document.body.addEventListener("keydown", this.#onKeyDown);
		document.body.addEventListener("keyup", this.#onKeyUp);
		this.#element.addEventListener("mousemove", this.#onMouseMove);
		this.#element.addEventListener("mouseleave", this.#onMouseLeave);
	}

	dispose() {
		this.#panAnimation.stop();
		this.#zoomAnimation.stop();
		document.body.removeEventListener("keydown", this.#onKeyDown);
		document.body.removeEventListener("keyup", this.#onKeyUp);
		this.#element.removeEventListener("mousemove", this.#onMouseMove);
		this.#element.removeEventListener("mouseleave", this.#onMouseLeave);
	}

	#onPanStep(msSinceStart: number) {
		const step = (this.#targetPanOffsetPx - this.#panOffsetPx) * SNAP_FACTOR;
		if (this.#panning !== 0) {
			const velocity = 1 + msSinceStart * ACCELERATION_PER_MS;
			// Pan at least as fast as the snapping animation to avoid a discontinuity.
			const targetStep = Math.max(KEYBOARD_PAN_PX_PER_FRAME * velocity, step);
			this.#targetPanOffsetPx += this.#panning * targetStep;
		}
		this.#panOffsetPx += step;
		if (Math.abs(step) > 1e-1) this.#onPanned(step);
		else this.#panAnimation.stop();
	}

	#onZoomStep(msSinceStart: number) {
		const step = (this.#targetZoomRatio - this.#zoomRatio) * SNAP_FACTOR;
		if (this.#zooming !== 0) {
			const velocity = 1 + msSinceStart * ACCELERATION_PER_MS;
			// Zoom at least as fast as the snapping animation to avoid a discontinuity.
			const targetStep = Math.max(ZOOM_RATIO_PER_FRAME * velocity, step);
			this.#targetZoomRatio += this.#zooming * targetStep;
		}
		this.#zoomRatio += step;
		if (Math.abs(step) > 1e-6) this.#onZoomed(this.#mouseX ?? this.#element.clientWidth / 2, step);
		else this.#zoomAnimation.stop();
	}

	#onMouseMove = (event: MouseEvent) => {
		this.#mouseX = event.clientX - this.#element.getBoundingClientRect().left;
	};

	#onMouseLeave = () => {
		this.#mouseX = null;
	};

	#onKeyDown = (event: KeyboardEvent) => {
		if (!(event instanceof KeyboardEvent) || isEditable(event.target) || event.ctrlKey || event.metaKey || !this.#enabled()) return;
		const pan = keyToPan(event);
		if (pan !== 0) {
			if (this.#panning !== pan) {
				this.#panAnimation.stop();
				this.#panOffsetPx = 0;
				this.#targetPanOffsetPx = pan * INITIAL_PAN_STEP_PX;
			}
			this.#panning = pan;
			this.#panAnimation.start(DEFAULT_ANIMATION_DURATION);
		}
		const zoom = keyToZoom(event);
		if (zoom !== 0) {
			if (this.#zooming !== zoom) {
				this.#zoomAnimation.stop();
				this.#zoomRatio = 0;
				this.#targetZoomRatio = zoom * INITIAL_ZOOM_STEP;
			}
			this.#zooming = zoom;
			this.#zoomAnimation.start(DEFAULT_ANIMATION_DURATION);
		}
	};

	#onKeyUp = (event: KeyboardEvent) => {
		if (!(event instanceof KeyboardEvent) || event.ctrlKey || event.metaKey) return;
		if (keyToPan(event) === this.#panning) this.#panning = 0;
		if (keyToZoom(event) === this.#zooming) this.#zooming = 0;
	};
}
