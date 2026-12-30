import type { MotionOptions, MotionController } from "../motion-runtime";
export type BorderBeamOptions = MotionOptions & { locale?: "en" | "zh"; showControls?: boolean; size?: "md" | "sm" | "line" | "pulse-inner" | "pulse-outside"; colorVariant?: "colorful" | "mono" | "ocean" | "sunset" | "forest" | "candy" | "ice" | "gold"; strength?: number; active?: boolean; theme?: "dark" | "light" };
export function mountBorderBeam(target: HTMLElement, options?: BorderBeamOptions): Omit<MotionController, "update"> & { update(options: BorderBeamOptions): void };
