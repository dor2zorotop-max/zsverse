import type { MotionOptions, MotionController } from "../motion-runtime";
export type ShareInviteOptions = MotionOptions & {
  locale?: "en" | "zh";
  invite?: {
    title: string; code: string; status: string; description: string; feedback: string;
    copyLabel: string; shareLabel: string; closeLabel: string;
    copy: () => void; share?: () => void; close: () => void;
  };
};
export function mountShareInvite(target: HTMLElement, options?: ShareInviteOptions): MotionController;
