import type { MotionOptions, MotionController } from "../motion-runtime";
export type GlassFolderOptions = MotionOptions & {
  folder?: { label: string; count: number; previews: string[] };
};
export function mountGlassFolder(target: HTMLElement, options?: GlassFolderOptions): MotionController;
