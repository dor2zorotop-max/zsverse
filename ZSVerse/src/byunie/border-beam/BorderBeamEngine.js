/*!
border-beam@1.4.1 · Jakub Antalik · https://libraries.dev/beam

MIT License

Copyright (c) 2026 Jakub Antalik

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// src/lib/motion-core/libraries-dev/select-choice.jsx
import { useId, useRef } from "react";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { jsx, jsxs } from "react/jsx-runtime";
function SelectChoice({ label, value, items, onChange, disabled = false }) {
  const id = useId();
  const container = useRef(null);
  const current = items.find(([key]) => key === value)?.[1];
  return /* @__PURE__ */ jsxs("div", { className: "library-field", ref: container, children: [
    /* @__PURE__ */ jsx("span", { id, children: label }),
    /* @__PURE__ */ jsxs(Select.Root, { value, onValueChange: (next) => {
      if (next != null) onChange(next);
    }, disabled, children: [
      /* @__PURE__ */ jsxs(Select.Trigger, { className: "library-select-trigger", "aria-labelledby": id, children: [
        /* @__PURE__ */ jsx("span", { children: current }),
        /* @__PURE__ */ jsx(Select.Icon, { children: /* @__PURE__ */ jsx(ChevronDown, { "aria-hidden": "true", size: 14 }) })
      ] }),
      /* @__PURE__ */ jsx(Select.Portal, { container, children: /* @__PURE__ */ jsx(Select.Positioner, { className: "library-select-positioner", align: "start", side: "top", sideOffset: 6, alignItemWithTrigger: false, children: /* @__PURE__ */ jsx(Select.Popup, { className: "library-select-popup", children: /* @__PURE__ */ jsx(Select.List, { children: items.map(([key, text]) => /* @__PURE__ */ jsxs(Select.Item, { value: key, className: "library-select-item", children: [
        /* @__PURE__ */ jsx(Select.ItemText, { children: text }),
        /* @__PURE__ */ jsx(Select.ItemIndicator, { children: /* @__PURE__ */ jsx(Check, { "aria-hidden": "true", size: 14 }) })
      ] }, key)) }) }) }) })
    ] })
  ] });
}

// src/lib/motion-core/libraries-dev/demo-controls.jsx
import { useId as useId2 } from "react";
import { jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
function RangeControl({ label, value, min = 0, max = 100, step = 1, display = value, onChange, disabled = false }) {
  return /* @__PURE__ */ jsxs2("label", { className: "library-field library-range", children: [
    /* @__PURE__ */ jsx2("span", { children: label }),
    /* @__PURE__ */ jsxs2("span", { className: "library-range-row", children: [
      /* @__PURE__ */ jsx2("input", { "aria-label": label, type: "range", ...{ value, min, max, step, disabled }, onChange: (event) => onChange(event.target.valueAsNumber) }),
      /* @__PURE__ */ jsx2("span", { className: "library-range-value", "aria-hidden": "true", children: display })
    ] })
  ] });
}

// src/lib/motion-core/libraries-dev/border-beam.jsx
import { useLayoutEffect, useRef as useRef2 } from "react";
import { BorderBeam } from "border-beam";

// src/lib/motion-core/libraries-dev/use-demo-option.js
import { useState } from "react";
function useDemoOption(option, fallback) {
  const [current, setCurrent] = useState({ option, value: option ?? fallback });
  const changed = !Object.is(option, current.option);
  const value = changed ? option ?? fallback : current.value;
  if (changed) setCurrent({ option, value });
  return [value, (next) => setCurrent({ option, value: next })];
}

// src/lib/motion-core/libraries-dev/border-beam.jsx
import { Fragment, jsx as jsx3, jsxs as jsxs3 } from "react/jsx-runtime";
var sizes = {
  md: ["Traveling", "\u73AF\u7ED5"],
  sm: ["Compact", "\u7D27\u51D1"],
  line: ["Bottom line", "\u5E95\u90E8\u626B\u5149"],
  "pulse-inner": ["Inner pulse", "\u5185\u4FA7\u547C\u5438"],
  "pulse-outside": ["Outer pulse", "\u5916\u6EA2\u547C\u5438"]
};
var palettes = {
  colorful: ["Rainbow", "\u5F69\u8679", "#b696fd"],
  mono: ["Mono", "\u5355\u8272", "#a5a9b9"],
  ocean: ["Ocean", "\u6D77\u6D0B", "#7797ff"],
  sunset: ["Sunset", "\u843D\u65E5", "#ee8d58"],
  forest: ["Forest", "\u68EE\u6797", "#55ca99"],
  candy: ["Candy", "\u7CD6\u679C", "#e773cb"],
  ice: ["Ice", "\u51B0\u84DD", "#72d3e4"],
  gold: ["Gold", "\u91D1\u8272", "#d4a650"]
};
function InterpolatedBeam(props) {
  const beam = useRef2(null);
  useLayoutEffect(() => {
    const target = beam.current;
    const document = target.ownerDocument;
    if (target.getRootNode() === document) return;
    const upstreamStyle = target.previousElementSibling;
    if (upstreamStyle?.tagName !== "STYLE") return;
    const registration = document.createElement("style");
    const sync = () => {
      registration.textContent = [...upstreamStyle.sheet?.cssRules ?? []].filter((rule) => rule.cssText.startsWith("@property ")).map((rule) => rule.cssText).join("\n");
    };
    sync();
    document.head.append(registration);
    const observer = new MutationObserver(sync);
    observer.observe(upstreamStyle, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      registration.remove();
    };
  }, []);
  return /* @__PURE__ */ jsx3(BorderBeam, { ...props, ref: beam });
}
function BorderBeamDemo({ reducedMotion, locale, options = {} }) {
  const zh = locale === "zh";
  const { size: initialSize, colorVariant: initialPalette, strength: initialStrength, active: initialActive, theme = "light" } = options;
  const [size, setSize] = useDemoOption(initialSize, "md");
  const [palette, setPalette] = useDemoOption(initialPalette, "colorful");
  const [strength, setStrength] = useDemoOption(initialStrength, 0.9);
  const [active, setActive] = useDemoOption(initialActive, true);
  const dark = theme !== "light";
  const [, , accent] = palettes[palette];
  const fg = dark ? "#f0eef6" : "#201c2b";
  const muted = dark ? "#a29eaf" : "#595269";
  const rule = dark ? "#312c3b" : "#e5e5e5";
  function wrap(child, radius, style) {
    const steady = reducedMotion && active && strength > 0;
    return /* @__PURE__ */ jsx3(
      InterpolatedBeam,
      {
        size,
        colorVariant: palette,
        borderRadius: radius,
        theme,
        active: active && !reducedMotion,
        strength,
        style: {
          ...style,
          ...steady ? { borderRadius: radius, outline: `1px solid ${accent}`, boxShadow: `0 0 ${10 * strength}px ${accent}` } : {}
        },
        children: child
      },
      reducedMotion ? "steady" : "moving"
    );
  }
  const toggle = /* @__PURE__ */ jsx3(
    "button",
    {
      type: "button",
      "aria-pressed": active,
      onClick: () => setActive(!active),
      style: { padding: "0 16px", minHeight: 41, color: fg, borderRadius: 13, border: 0, background: dark ? "#282332" : "#f4f4f4", font: "inherit", fontSize: 13, fontWeight: 650, cursor: "pointer" },
      children: active ? zh ? "\u6682\u505C\u6D41\u5149" : "Pause beam" : zh ? "\u5F00\u542F\u6D41\u5149" : "Start beam"
    }
  );
  const panel = /* @__PURE__ */ jsxs3(
    "section",
    {
      "aria-label": zh ? "\u63CF\u8FB9\u6F14\u793A" : "Border beam demo",
      style: { borderRadius: 23, color: fg, background: dark ? "#1a1721" : "#fff", padding: "20px 19px 18px", border: `1px solid ${rule}` },
      children: [
        /* @__PURE__ */ jsxs3("div", { style: { display: "flex", gap: 14, alignItems: "center" }, children: [
          /* @__PURE__ */ jsx3("span", { "aria-hidden": "true", style: { position: "relative", display: "grid", placeItems: "center", width: 43, height: 43, flex: "0 0 43px", borderRadius: 14, background: dark ? "#352747" : "#efe1fc", boxShadow: "inset 0 1px #ffffff25" }, children: /* @__PURE__ */ jsx3("span", { style: { width: 14, height: 14, border: `2px solid ${dark ? "#d7bbfb" : "#6d3a93"}`, borderRadius: 4, transform: "rotate(45deg)" } }) }),
          /* @__PURE__ */ jsxs3("div", { style: { minWidth: 0, textAlign: "start", display: "grid", gap: 4 }, children: [
            /* @__PURE__ */ jsx3("strong", { style: { fontSize: 15, fontWeight: 700 }, children: zh ? "\u8FB9\u7F18\u5149\u6548" : "Edge lighting" }),
            /* @__PURE__ */ jsx3("span", { "aria-live": "polite", style: { color: muted, fontSize: 12 }, children: active ? zh ? "\u8FD0\u884C\u4E2D" : "Active" : zh ? "\u5DF2\u6682\u505C" : "Paused" })
          ] })
        ] }),
        /* @__PURE__ */ jsx3("div", { style: { display: "flex", justifyContent: "end", marginTop: 15 }, children: size === "sm" ? wrap(toggle, 13) : toggle })
      ]
    }
  );
  return /* @__PURE__ */ jsxs3(Fragment, { children: [
    /* @__PURE__ */ jsx3("div", { className: "library-visual", children: /* @__PURE__ */ jsx3("div", { style: { width: "min(300px, 100%)", margin: "auto" }, children: size === "sm" ? panel : wrap(panel, 23, { width: "100%" }) }) }),
    /* @__PURE__ */ jsxs3("div", { className: "library-controls", children: [
      /* @__PURE__ */ jsx3(SelectChoice, { label: zh ? "\u5149\u6548" : "Effect", value: size, onChange: setSize, items: Object.entries(sizes).map(([key, labels]) => [key, labels[Number(zh)]]) }),
      /* @__PURE__ */ jsx3(SelectChoice, { label: zh ? "\u8272\u677F" : "Palette", value: palette, onChange: setPalette, items: Object.entries(palettes).map(([key, labels]) => [key, labels[Number(zh)]]) }),
      /* @__PURE__ */ jsx3(RangeControl, { label: zh ? "\u5F3A\u5EA6" : "Intensity", min: 0, max: 1, step: 0.05, value: strength, display: Math.round(strength * 100) + "%", onChange: setStrength })
    ] })
  ] });
}

// src/lib/motion-core/libraries-dev/mount.jsx
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { createSurface } from "../motion-runtime";
import { jsx as jsx4 } from "react/jsx-runtime";
var stylesBySlug = {
  "liquid-metal": ["metal-fx-styles", "mfx-bare-style", "mfx-bend-style"]
};
function Demo({ Scene, options, reducedMotion, preview, onReady }) {
  const locale = options.locale ?? "en";
  useEffect(() => {
    onReady?.();
  }, [onReady]);
  return /* @__PURE__ */ jsx4(
    "div",
    {
      className: "library-demo",
      lang: locale,
      "data-preview": preview,
      "data-controls": options.showControls !== false,
      "data-reduced": reducedMotion,
      children: /* @__PURE__ */ jsx4(Scene, { options, reducedMotion, preview, locale })
    }
  );
}
function mountLibraryDemo(target, initialOptions, scene2, settings = {}) {
  const { Scene, slug, width, height, css } = scene2;
  const { preview = false, onReady } = settings;
  let options = { ...initialOptions };
  let destroyed = false;
  const scope = createSurface(target, { markup: "", css, width, height, responsive: true }, options);
  const reactRoot = createRoot(scope.body);
  const document = target.ownerDocument;
  const media = document.defaultView.matchMedia("(prefers-reduced-motion: reduce)");
  const draw = () => reactRoot.render(
    /* @__PURE__ */ jsx4(Demo, { Scene, options, reducedMotion: scope.reduced() || document.hidden, preview, onReady })
  );
  const styleIds = stylesBySlug[slug];
  if (styleIds) {
    const mirror = () => {
      for (const id of styleIds) {
        const source = document.getElementById(id);
        if (source && !scope.root.getElementById(id)) scope.root.append(source.cloneNode(true));
      }
    };
    const observer = new document.defaultView.MutationObserver(mirror);
    observer.observe(document.head, { childList: true });
    scope.addCleanup(() => observer.disconnect());
    mirror();
  }
  scope.on(media, "change", draw);
  scope.on(document, "visibilitychange", draw);
  draw();
  return {
    ...scope.controller,
    update(next) {
      if (destroyed) return;
      options = { ...options, ...next };
      scope.controller.update(next);
      draw();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      scope.controller.destroy();
      queueMicrotask(() => reactRoot.unmount());
    }
  };
}

// src/lib/motion-core/libraries-dev/border-beam-entry.js
var scene = { slug: "border-beam", width: 820, height: 440, css: ".library-demo {\n  display: flex;\n  flex-direction: column;\n  justify-content: center;\n  align-items: center;\n  gap: 18px;\n  padding: 20px 16px;\n  min-height: var(--motion-height);\n  background: #fff;\n  color: #111;\n  color-scheme: light;\n  font: 14px/1.4 system-ui, sans-serif;\n}\n\n.library-visual {\n  display: grid;\n  place-items: center;\n  width: 100%;\n  min-width: 0;\n  flex: 1;\n}\n\n.library-demo[data-preview=true] .library-controls,\n.library-demo[data-controls=false] .library-controls {\n  display: none;\n}\n\n.library-controls {\n  display: flex;\n  flex-wrap: wrap;\n  justify-content: flex-start;\n  align-items: end;\n  gap: 12px 18px;\n  width: min(100%, 560px);\n  margin: 0;\n  padding-top: 12px;\n  border-top: 1px solid #ededed;\n}\n\n.library-field {\n  display: grid;\n  min-width: 0;\n  max-width: 100%;\n  gap: 5px;\n  padding: 0;\n  margin: 0;\n  border: 0;\n  color: #646464;\n  font: 500 12px/1.35 system-ui, sans-serif;\n}\n\n.library-field legend { margin-bottom: 5px; padding: 0; }\n.library-segments {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 3px;\n}\n.library-segments label { position: relative; display: grid; cursor: pointer; }\n.library-segments input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; margin: 0; cursor: inherit; }\n.library-segments span,\n.library-controls > button,\n.library-select-trigger {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  min-height: 32px;\n  max-width: 100%;\n  padding: 4px 8px;\n  border: 0;\n  border-radius: 6px;\n  background: #f4f4f4;\n  color: #111;\n  font: 500 13px/1.35 system-ui, sans-serif;\n}\n.library-segments input:checked + span,\n.library-controls > button[aria-pressed=true] { background: #111; color: #fff; }\n.library-segments input:disabled + span { opacity: .55; }\n.library-segments label:has(:disabled) { cursor: default; }\n.library-controls > button, .library-select-trigger { cursor: pointer; }\n.library-controls :is(button, input):disabled { cursor: default; }\n.library-controls > button:disabled, .library-select-trigger:disabled { opacity: .55; }\n.library-select-trigger {\n  justify-content: space-between;\n  gap: 10px;\n  min-width: 88px;\n  background: #fff;\n  box-shadow: inset 0 0 0 1px #e5e5e5;\n}\n.library-select-trigger svg, .library-select-item svg { display: block; }\n.library-select-positioner { z-index: 8; }\n.library-select-popup {\n  min-width: var(--anchor-width);\n  max-height: min(248px, var(--available-height));\n  overflow-y: auto;\n  overscroll-behavior: contain;\n  outline: none;\n  padding: 4px;\n  border-radius: 9px;\n  background: #fff;\n  box-shadow: 0 4px 16px #0002;\n  color: #111;\n  font: 500 13px/1.35 system-ui, sans-serif;\n}\n.library-select-item {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  gap: 12px;\n  min-height: 32px;\n  padding: 4px 8px;\n  border-radius: 5px;\n  cursor: pointer;\n  outline: none;\n}\n.library-select-item[data-highlighted], .library-select-trigger[data-popup-open] { background: #f4f4f4; }\n.library-range-row { display: flex; align-items: center; gap: 6px; }\n.library-range-value { min-width: 3ch; color: #111; font-variant-numeric: tabular-nums; }\n.library-controls input[type=range] { width: 86px; min-height: 32px; margin: 0; accent-color: #111; }\n.library-demo :is(button, input):focus-visible,\n.library-segments input:focus-visible + span {\n  outline: 2px solid #2563eb;\n  outline-offset: 2px;\n}\n.library-demo[data-reduced=true] :is(.library-visual, .library-visual *) {\n  animation-play-state: paused !important;\n  transition-duration: 0s !important;\n}\n\n@media (max-width: 360px) {\n  .library-demo { padding: 12px; gap: 12px; }\n  .library-controls { gap: 8px 12px; }\n}\n", Scene: BorderBeamDemo };
function mountBorderBeam(target, options = {}) {
  return mountLibraryDemo(target, options, scene);
}
export {
  mountBorderBeam
};
