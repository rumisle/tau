// Every layout change uses this spring: critically damped, with a 200 ms response.

const RESPONSE = 0.2;
const STIFFNESS = ((2 * Math.PI) / RESPONSE) ** 2;

export const SPRING = { type: "spring", stiffness: STIFFNESS, damping: 2 * Math.sqrt(STIFFNESS), mass: 1 } as const;
export const SPRING_PHYSICS = { stiffness: STIFFNESS, damping: 2 * Math.sqrt(STIFFNESS), mass: 1 };
