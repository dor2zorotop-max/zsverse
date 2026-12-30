import type { MotionOptions, MotionController } from "../motion-runtime";
export type HammerheadChartOptions = MotionOptions & { pointerOnly?: boolean };
export function mountHammerheadChart(target: HTMLElement, options?: HammerheadChartOptions): MotionController;
