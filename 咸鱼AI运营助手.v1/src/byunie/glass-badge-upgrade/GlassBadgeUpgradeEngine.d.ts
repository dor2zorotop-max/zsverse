import type { MotionOptions, MotionController } from '../motion-runtime';
export type GlassBadgeUpgradeOptions = MotionOptions & {
  open?: boolean; paused?: boolean; locale?: 'en' | 'zh';
  title?: string; description?: string; primaryLabel?: string; secondaryLabel?: string;
  background?: string; autoFocus?: boolean;
  onUpgrade?: () => void; onOpenChange?: (open: boolean) => void;
};
export function mountGlassBadgeUpgrade(target: HTMLElement, options?: GlassBadgeUpgradeOptions): Omit<MotionController, 'update'> & {
  update(options: GlassBadgeUpgradeOptions): void;
  getState(): { open: boolean; paused: boolean; ready: boolean; time: number; renderer: 'webgl' | 'fallback' };
};
