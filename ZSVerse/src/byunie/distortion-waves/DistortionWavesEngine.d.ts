import type { MotionOptions, MotionController } from "../motion-runtime";
export type DistortionWavesOptions = MotionOptions & { type?: "vertical" | "center" | "horizontal"; palette?: "colorful" | "green" | "ocean" | "sunset" | "mono" | (string & {}); revealed?: boolean; scrub?: number | null; showControls?: boolean; onRevealedChange?: (revealed: boolean) => void; onFinish?: (revealed: boolean) => void };
export function mountDistortionWaves(target: HTMLElement, options?: DistortionWavesOptions): Omit<MotionController, "update"> & { update(options: DistortionWavesOptions): void };
