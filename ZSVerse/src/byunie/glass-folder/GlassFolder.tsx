"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { mountGlassFolder, type GlassFolderOptions } from "./GlassFolderEngine.js";
import type { MotionController } from "../motion-runtime";

export function GlassFolder({ options, className, children }: {
  options?: GlassFolderOptions; className?: string; children?: ReactNode;
}) {
  const [surface, setSurface] = useState<HTMLElement>();
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<MotionController | null>(null);
  useEffect(() => {
    const instance = mountGlassFolder(host.current!, options);
    controller.current = instance;
    if (options?.folder) setSurface(instance.element);
    return () => { instance.destroy(); controller.current = null; };
    // Options are updated below without remounting the state machine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { controller.current?.update(options ?? {}); }, [options]);
  return <div ref={host} className={className} data-motion-component="glass-folder">
    {surface && createPortal(children, surface)}
  </div>;
}
