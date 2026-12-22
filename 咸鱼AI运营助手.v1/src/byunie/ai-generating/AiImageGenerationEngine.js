// Native DOM port of the preserved reference HTML. No iframe or runtime eval.
import { createSurface } from "../motion-runtime";
export function mountAiImageGeneration(target, options = {}) {
const scope = createSurface(target, {
    markup: '<div class="grid" id="dot-grid"></div>',
    css: `
        body {
            display: grid;
            place-items: center;
            padding-bottom: 34px;
        }
        .grid {
            display: grid;
            grid-template-columns: repeat(20, 18px);
            grid-template-rows: repeat(20, 18px);
            place-items: center;
        }
        .dot {
            width: 12px;
            height: 12px;
            border-radius: 50%;
            background: currentColor;
            opacity: .2;
            transform: scale(.333);
        }
    `,
    width: 400,
    height: 420
}, options);
const { document, window, requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout, setInterval, clearInterval, ResizeObserver, IntersectionObserver, matchMedia } = scope;

        document.addEventListener('DOMContentLoaded', () => {
            const grid = document.getElementById('dot-grid');
            
            const cols = 20;
            const rows = 20;
            const dots = [];
            
            const effectRadius = 110; 
            
            const minScale = 0.333; 
            // 【核心调整】：把最大缩放值从 1 降到了 0.65，让点变得更小、更克制
            const maxScale = 0.65;     


            for (let i = 0; i < rows * cols; i++) {
                const dot = document.createElement('div');
                dot.className = 'dot';
                grid.appendChild(dot);
                
                dots.push({
                    el: dot,
                    x: (i % cols - cols / 2) * 18,     
                    y: (Math.floor(i / cols) - rows / 2) * 18
                });
            }

            const orbs = [
                { rx: 90, ry: 70, sx: 0.7, sy: 1.1, px: 0, py: 0, pulseSpeed: 0 },
                { rx: 70, ry: 95, sx: -1.2, sy: 0.8, px: 2, py: 1.5, pulseSpeed: 0.35 }
            ];

            const animateDots = (timestamp) => {
                const time = timestamp * 0.0012;

                const activeFocus = orbs.map(orb => {
                    const weight = orb.pulseSpeed > 0 
                        ? (Math.sin(time * orb.pulseSpeed) + 1) / 2 
                        : 1;

                    return {
                        x: Math.sin(time * orb.sx + orb.px) * orb.rx,
                        y: Math.cos(time * orb.sy + orb.py) * orb.ry,
                        weight: weight
                    };
                });

                dots.forEach((dot) => {
                    let combinedIntensity = 0;

                    activeFocus.forEach(focus => {
                        const dx = focus.x - dot.x;
                        const dy = focus.y - dot.y;
                        const distance = Math.sqrt(dx * dx + dy * dy);

                        if (distance < effectRadius) {
                            let intensity = 1 - (distance / effectRadius);
                            intensity = Math.pow(intensity, 1.4) * focus.weight; 
                            
                            combinedIntensity += intensity;
                        }
                    });

                    combinedIntensity = Math.min(1.0, combinedIntensity);

                    if (combinedIntensity > 0.01) {
                        const scale = minScale + (maxScale - minScale) * combinedIntensity;

                        dot.el.style.transform = `translateZ(0) scale(${scale})`;
                        dot.el.style.opacity = String(.2 + .75 * combinedIntensity);
                    } else {
                        dot.el.style.transform = `translateZ(0) scale(${minScale})`;
                        dot.el.style.opacity = '.2';
                    }
                });

                requestAnimationFrame(animateDots);
            };

            requestAnimationFrame(animateDots);
        });
    

scope.ready();
return scope.controller;
}
