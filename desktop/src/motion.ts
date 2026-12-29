// Every layout change uses this spring: critically damped, with a 200 ms response.

const RESPONSE = 0.2;
const STIFFNESS = ((2 * Math.PI) / RESPONSE) ** 2;

export const SPRING = { type: "spring", stiffness: STIFFNESS, damping: 2 * Math.sqrt(STIFFNESS), mass: 1 } as const;
export const SPRING_PHYSICS = { stiffness: STIFFNESS, damping: 2 * Math.sqrt(STIFFNESS), mass: 1 };

/** How long one round of what moves while an agent works takes. It moves in the first third, and rests in the others:
 * each frame makes the system redraw much of the window, which on a large screen kept the GPU busy and the Mac hot. */
export const ROUND = 2850;
/** All rounds start together, so that they rest together. */
export const round = () => ({ duration: ROUND, delay: ROUND - (Date.now() % ROUND), iterations: "infinite" as const, easing: "linear" as const, frameRate: 60 });
