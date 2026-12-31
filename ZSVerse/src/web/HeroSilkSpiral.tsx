import { useEffect, useRef } from 'react'

/**
 * H1A V5.1 Sculpted 4-Layer Silver-White Silk Spiral Dynamic Background
 * Aligned 1:1 with Home01A_Apple×MiniMax晨曦极简_首屏Hero.jpg and V5.1 reference prototype:
 * - Layer 1: Soft atmospheric depth-of-field silver under-veil (blur 16px, 22s breath)
 * - Layer 2: Primary sculpted pearl-satin spiral ribbon + inner fold crease + upper-right curled crest + specular rim (16s wave)
 * - Layer 3: Counter-twisting 3D interlocking helix satin ribbon + sheer upper-left ribbon (19s counter-wave)
 * - Layer 4: Pearl-starlight micro-glints anchored at twist crests + 4 gliding starlight specks along helix spines
 * - Respects prefers-reduced-motion: reduce (freezes cleanly on the composed iconic first frame, disables rAF & animateMotion)
 */
export function HeroSilkSpiral({
  reduced,
  active,
}: {
  reduced: boolean
  active: boolean
}) {
  const wrapRef = useRef<HTMLDivElement>(null)

  // Ultra-smooth damped pointer parallax on desktop (>= 768px) when motion is active
  useEffect(() => {
    const host = wrapRef.current
    if (!host) return

    const layers = Array.from(host.querySelectorAll<SVGGElement>('[data-parallax]'))
    if (reduced || !active) {
      layers.forEach(el => {
        el.style.translate = ''
      })
      return
    }

    const desktopFinePointer = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(min-width: 768px) and (pointer: fine)').matches
    if (!desktopFinePointer) return

    let tx = 0
    let ty = 0
    let cx = 0
    let cy = 0
    let rafId = 0

    const onPointerMove = (e: PointerEvent) => {
      if (!window.innerWidth || !window.innerHeight) return
      tx = Math.max(-14, Math.min(14, (e.clientX / window.innerWidth - 0.5) * 20))
      ty = Math.max(-10, Math.min(10, (e.clientY / window.innerHeight - 0.5) * 14))
    }
    const onPointerLeave = () => {
      tx = 0
      ty = 0
    }

    const tick = () => {
      cx += (tx - cx) * 0.05
      cy += (ty - cy) * 0.05
      layers.forEach(el => {
        const k = Number.parseFloat(el.getAttribute('data-parallax') || '0.5')
        el.style.translate = `${(cx * k).toFixed(2)}px ${(cy * k).toFixed(2)}px`
      })
      rafId = window.requestAnimationFrame(tick)
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    document.documentElement.addEventListener('pointerleave', onPointerLeave, { passive: true })
    rafId = window.requestAnimationFrame(tick)

    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('pointermove', onPointerMove)
      document.documentElement.removeEventListener('pointerleave', onPointerLeave)
      layers.forEach(el => {
        el.style.translate = ''
      })
    }
  }, [reduced, active])

  return (
    <div
      ref={wrapRef}
      className={`zv-hero-spiral-layer${reduced ? ' is-reduced' : ''}`}
      data-testid="hero-silk-spiral"
      data-motion={reduced ? 'reduced' : (active ? 'active' : 'paused')}
      data-layers="4"
      aria-hidden="true"
    >
      <svg
        className="zv-hero-spiral-svg"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <filter id="zvSilkSoftBlur" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="16" />
          </filter>
          <filter id="zvGlintGlow" x="-120%" y="-120%" width="340%" height="340%">
            <feGaussianBlur stdDeviation="4.5" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          {/* Primary Sweeping Satin Silk Band A */}
          <linearGradient id="zvSilkGradMain" x1="6%" y1="78%" x2="94%" y2="22%">
            <stop offset="0%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
            <stop offset="16%" stopColor="var(--zv-silk-a-1)" />
            <stop offset="38%" stopColor="var(--zv-silk-a-2)" />
            <stop offset="58%" stopColor="var(--zv-silk-a-0)" />
            <stop offset="78%" stopColor="var(--zv-silk-a-2)" />
            <stop offset="93%" stopColor="var(--zv-silk-a-3)" />
            <stop offset="100%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
          </linearGradient>

          {/* Feathered Cross-Section Shading for 3D Silk Fold Depth (zero hard ends) */}
          <linearGradient id="zvSilkFoldShadeA" x1="22%" y1="0%" x2="64%" y2="100%">
            <stop offset="0%" stopColor="var(--zv-silk-a-0)" stopOpacity="0" />
            <stop offset="22%" stopColor="var(--zv-silk-a-0)" stopOpacity="0.82" />
            <stop offset="52%" stopColor="var(--zv-silk-a-1)" stopOpacity="0.92" />
            <stop offset="78%" stopColor="var(--zv-silk-a-2)" stopOpacity="0.72" />
            <stop offset="100%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
          </linearGradient>

          {/* Counter-Twisting Helix Ribbon B */}
          <linearGradient id="zvSilkGradHelix" x1="0%" y1="65%" x2="100%" y2="25%">
            <stop offset="0%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
            <stop offset="22%" stopColor="var(--zv-silk-b-1)" />
            <stop offset="48%" stopColor="var(--zv-silk-b-0)" />
            <stop offset="72%" stopColor="var(--zv-silk-b-2)" />
            <stop offset="90%" stopColor="var(--zv-silk-b-3)" />
            <stop offset="100%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
          </linearGradient>

          {/* Upper-Right Sculpted Crest Loop C (smooth fade-in from 0 opacity at tapered tail) */}
          <linearGradient id="zvSilkGradCrest" x1="0%" y1="92%" x2="100%" y2="10%">
            <stop offset="0%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
            <stop offset="16%" stopColor="var(--zv-silk-a-2)" stopOpacity="0.16" />
            <stop offset="36%" stopColor="var(--zv-silk-a-0)" stopOpacity="0.94" />
            <stop offset="68%" stopColor="var(--zv-silk-a-2)" stopOpacity="0.84" />
            <stop offset="90%" stopColor="var(--zv-silk-b-1)" stopOpacity="0.60" />
            <stop offset="100%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
          </linearGradient>

          {/* Upper-Right Sheer Wing (seamless 0-opacity tapered tail emergence) */}
          <linearGradient id="zvSilkGradWing" x1="0%" y1="88%" x2="100%" y2="12%">
            <stop offset="0%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
            <stop offset="24%" stopColor="var(--zv-silk-a-1)" stopOpacity="0.32" />
            <stop offset="56%" stopColor="var(--zv-silk-a-0)" stopOpacity="0.78" />
            <stop offset="86%" stopColor="var(--zv-silk-a-2)" stopOpacity="0.54" />
            <stop offset="100%" stopColor="var(--zv-silk-a-4)" stopOpacity="0" />
          </linearGradient>

          {/* Atmospheric Under-Veil Ribbon */}
          <linearGradient id="zvSilkGradVeil" x1="0%" y1="80%" x2="100%" y2="18%">
            <stop offset="0%" stopColor="var(--zv-silk-veil-1)" />
            <stop offset="45%" stopColor="var(--zv-silk-veil-0)" />
            <stop offset="75%" stopColor="var(--zv-silk-veil-2)" />
            <stop offset="100%" stopColor="var(--zv-silk-veil-1)" />
          </linearGradient>

          {/* Crisp Pure-White Specular Rim Stroke (feathers smoothly to 0 at both ends) */}
          <linearGradient id="zvSilkSpecularStroke" x1="0%" y1="75%" x2="100%" y2="20%">
            <stop offset="0%" stopColor="var(--zv-silk-spec)" stopOpacity="0" />
            <stop offset="14%" stopColor="var(--zv-silk-spec)" stopOpacity="0.76" />
            <stop offset="32%" stopColor="var(--zv-silk-spec)" stopOpacity="0.95" />
            <stop offset="58%" stopColor="var(--zv-silk-spec)" stopOpacity="0.88" />
            <stop offset="84%" stopColor="var(--zv-silk-spec)" stopOpacity="0.96" />
            <stop offset="100%" stopColor="var(--zv-silk-spec)" stopOpacity="0" />
          </linearGradient>

          {/* Luminous Pearl Glint Halo */}
          <radialGradient id="zvGlintRad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--zv-silk-glint-core)" stopOpacity="1" />
            <stop offset="35%" stopColor="var(--zv-silk-glint-halo)" stopOpacity="0.85" />
            <stop offset="100%" stopColor="var(--zv-silk-glint-halo)" stopOpacity="0" />
          </radialGradient>

          {/* Motion Paths for Gliding Pearl Starlight Specks */}
          <path id="zvGlintPathA" d="M -40,680 C 170,565 290,720 490,628 C 700,530 840,260 1070,222 C 1225,196 1350,315 1510,275" />
          <path id="zvGlintPathB" d="M -40,560 C 190,615 320,765 555,660 C 790,555 950,365 1175,392 C 1315,408 1410,335 1520,220" />
        </defs>

        {/* LAYER 1: Soft Blurred Atmospheric Silver Under-Veil (Depth of Field) */}
        <g className="zv-silk-group-veil" data-parallax="0.35" filter="url(#zvSilkSoftBlur)" opacity="0.88">
          <path
            d="M -180,648 C 85,512 268,716 495,625 C 725,530 865,205 1110,185 C 1285,170 1425,305 1620,240 C 1630,305 1630,375 1620,438 C 1410,492 1265,345 1095,365 C 885,392 755,665 505,745 C 272,820 82,676 -180,818 Z"
            fill="url(#zvSilkGradVeil)"
          />
          <path
            d="M -180,475 C 145,542 330,740 590,645 C 840,550 980,350 1235,385 C 1380,405 1495,350 1620,275 C 1628,318 1628,365 1620,408 C 1475,495 1335,522 1190,485 C 955,420 825,625 570,715 C 315,805 120,618 -180,578 Z"
            fill="url(#zvSilkGradVeil)"
            opacity="0.72"
          />
        </g>

        {/* LAYER 2: Primary Sculpted Satin Ribbon A (Main Diagonal Sweep + Seamless Tapered Silk Crest) */}
        <g className="zv-silk-group-primary" data-parallax="0.75">
          <path
            d="M -180,582 C 65,525 215,664 405,676 C 565,686 680,555 815,395 C 935,252 1045,198 1175,232 C 1310,268 1435,352 1620,305 C 1628,348 1628,392 1620,432 C 1425,482 1285,388 1155,356 C 1042,328 965,375 855,495 C 725,638 585,768 400,758 C 195,746 58,626 -180,718 Z"
            fill="url(#zvSilkGradMain)"
          />
          <path
            d="M -180,636 C 85,572 225,702 415,708 C 580,714 700,585 832,428 C 948,290 1052,245 1170,278 C 1295,314 1425,398 1620,352 C 1626,372 1626,392 1620,408 C 1420,452 1280,360 1160,328 C 1048,298 955,342 842,468 C 710,615 578,742 408,735 C 215,726 75,612 -180,686 Z"
            fill="url(#zvSilkFoldShadeA)"
            opacity="0.72"
          />
          {/* Sculpted Upper-Right Crest Loop C: continuous cubic Bezier taper back to exact start point (zero exposed Z cut) */}
          <path
            d="M 575,618 C 680,520 770,360 880,256 C 968,174 1038,166 1112,168 C 1238,170 1338,248 1435,252 C 1502,255 1555,220 1620,175 C 1628,208 1628,244 1620,278 C 1545,326 1460,348 1372,334 C 1272,318 1198,244 1100,252 C 978,262 872,374 756,488 C 684,558 625,596 575,618 Z"
            fill="url(#zvSilkGradCrest)"
            opacity="0.90"
          />
          {/* Sheer Upper-Right Silk Wing: continuous cubic Bezier taper back to exact start point (zero exposed Z cut) */}
          <path
            d="M 845,342 C 940,268 1055,198 1195,164 C 1320,134 1465,108 1620,52 C 1626,84 1626,116 1620,146 C 1485,192 1375,216 1255,232 C 1110,252 975,288 845,342 Z"
            fill="url(#zvSilkGradWing)"
            opacity="0.52"
          />
          <path
            d="M -180,582 C 65,525 215,664 405,676 C 565,686 680,555 815,395 C 935,252 1045,198 1175,232 C 1310,268 1435,352 1620,305"
            fill="none"
            stroke="url(#zvSilkSpecularStroke)"
            strokeWidth="2.1"
          />
          <path
            d="M -180,718 C 58,626 195,746 400,758 C 585,768 725,638 855,495 C 965,375 1042,328 1155,356 C 1285,388 1425,482 1620,432"
            fill="none"
            stroke="var(--zv-silk-edge)"
            strokeWidth="1.15"
          />
          <path
            d="M 635,568 C 745,462 848,312 965,222 C 1025,176 1068,184 1116,186 C 1232,188 1322,256 1416,262 C 1482,266 1538,236 1605,190"
            fill="none"
            stroke="url(#zvSilkSpecularStroke)"
            strokeWidth="1.8"
          />
          <path
            d="M -160,648 C 85,580 220,708 410,718 C 575,726 700,595 835,442 C 955,306 1050,260 1168,292 C 1295,326 1420,412 1610,368"
            fill="none"
            stroke="var(--zv-silk-thread)"
            strokeWidth="1.0"
            opacity="0.65"
          />
        </g>

        {/* LAYER 3: Counter-Twisting Helix Silk Ribbon B (True 3D Spiral Interlock) */}
        <g className="zv-silk-group-helix" data-parallax="1.15">
          <path
            d="M -180,775 C 35,608 215,575 395,642 C 562,705 705,672 868,512 C 1005,376 1138,318 1285,358 C 1405,392 1510,468 1620,520 C 1628,552 1628,586 1620,618 C 1495,562 1388,472 1268,438 C 1135,400 1012,455 882,580 C 715,742 552,780 375,712 C 205,648 45,692 -180,868 Z"
            fill="url(#zvSilkGradHelix)"
            opacity="0.88"
          />
          <path
            d="M -180,492 C 55,472 200,564 368,625 C 510,678 648,628 778,518 C 918,398 1068,365 1235,425 C 1368,474 1485,436 1620,358 C 1626,374 1626,388 1620,400 C 1480,478 1352,510 1218,462 C 1062,406 922,436 788,550 C 650,668 505,715 352,658 C 188,598 48,520 -180,544 Z"
            fill="url(#zvSilkFoldShadeA)"
            opacity="0.56"
          />
          <path
            d="M -180,775 C 35,608 215,575 395,642 C 562,705 705,672 868,512 C 1005,376 1138,318 1285,358 C 1405,392 1510,468 1620,520"
            fill="none"
            stroke="url(#zvSilkSpecularStroke)"
            strokeWidth="1.85"
          />
          <path
            d="M -180,868 C 45,692 205,648 375,712 C 552,780 715,742 882,580 C 1012,455 1135,400 1268,438 C 1388,472 1495,562 1620,618"
            fill="none"
            stroke="var(--zv-silk-edge)"
            strokeWidth="0.95"
            opacity="0.72"
          />
          <path
            d="M -180,492 C 55,472 200,564 368,625 C 510,678 648,628 778,518 C 918,398 1068,365 1235,425 C 1368,474 1485,436 1620,358"
            fill="none"
            stroke="var(--zv-silk-edge)"
            strokeWidth="0.85"
            opacity="0.55"
          />
        </g>

        {/* LAYER 4: Luminous Pearl-Starlight Micro-Glints Flowing Along Silk Ridges */}
        <g className="zv-silk-glints" data-parallax="1.35">
          <g className="zv-silk-glint-twinkle">
            <circle cx="176" cy="618" r="14" fill="url(#zvGlintRad)" />
            <circle cx="176" cy="618" r="2.4" fill="var(--zv-silk-glint-core)" />
          </g>
          <g className="zv-silk-glint-twinkle-slow">
            <circle cx="436" cy="676" r="16" fill="url(#zvGlintRad)" />
            <circle cx="436" cy="676" r="2.6" fill="var(--zv-silk-glint-core)" />
          </g>
          <g className="zv-silk-glint-twinkle">
            <circle cx="812" cy="402" r="15" fill="url(#zvGlintRad)" />
            <circle cx="812" cy="402" r="2.5" fill="var(--zv-silk-glint-core)" />
          </g>
          <g className="zv-silk-glint-twinkle-slow">
            <circle cx="1095" cy="212" r="18" fill="url(#zvGlintRad)" />
            <circle cx="1095" cy="212" r="3.0" fill="var(--zv-silk-glint-core)" />
          </g>
          <g className="zv-silk-glint-twinkle">
            <circle cx="1296" cy="362" r="14" fill="url(#zvGlintRad)" />
            <circle cx="1296" cy="362" r="2.3" fill="var(--zv-silk-glint-core)" />
          </g>
          <g className="zv-silk-glint-twinkle-slow">
            <circle cx="1376" cy="470" r="12" fill="url(#zvGlintRad)" />
            <circle cx="1376" cy="470" r="2.1" fill="var(--zv-silk-glint-core)" />
          </g>

          {!reduced && (
            <g className="zv-silk-motion-specks" filter="url(#zvGlintGlow)">
              <circle r="3.2" fill="var(--zv-silk-glint-core)" opacity="0.92">
                <animateMotion dur="18s" repeatCount="indefinite" begin="0s">
                  <mpath href="#zvGlintPathA" />
                </animateMotion>
              </circle>
              <circle r="2.4" fill="var(--zv-silk-glint-core)" opacity="0.78">
                <animateMotion dur="18s" repeatCount="indefinite" begin="-9s">
                  <mpath href="#zvGlintPathA" />
                </animateMotion>
              </circle>
              <circle r="2.8" fill="var(--zv-silk-glint-core)" opacity="0.86">
                <animateMotion dur="22s" repeatCount="indefinite" begin="-4s">
                  <mpath href="#zvGlintPathB" />
                </animateMotion>
              </circle>
              <circle r="2.0" fill="var(--zv-silk-glint-core)" opacity="0.70">
                <animateMotion dur="22s" repeatCount="indefinite" begin="-15s">
                  <mpath href="#zvGlintPathB" />
                </animateMotion>
              </circle>
            </g>
          )}
        </g>
      </svg>
    </div>
  )
}
