// Whether this is the demo app. It must be set before anything else runs (src/lab-on.ts).

export const LAB = (globalThis as { tauLab?: boolean }).tauLab === true;
