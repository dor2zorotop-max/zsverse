import type { MotionOptions, MotionController } from "../motion-runtime";
export type SailingTocOptions = MotionOptions & {
  entries?: { id: string; label: string }[];
  active?: number;
  title?: string;
};
export function mountSailingToc(target: HTMLElement, options?: SailingTocOptions): MotionController;
