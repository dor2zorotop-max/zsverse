import {createSurface} from '../motion-runtime';


/* Supplied HTML adaptation. Design reference: @Irakkkl.
   No separate source or embedded-photo license was supplied or verified. */


function createImageDustDisintegration(scope, initial={}) {
  const {document,window,on,requestAnimationFrame,cancelAnimationFrame}=scope;
  const root=document.getElementById('imageDustDisintegration');
  const rectOf=node=>scope.rect?scope.rect(node):node.getBoundingClientRect();
  const cardShell = document.getElementById('cardShell');
  const card = document.getElementById('card');
  const photoSharp = document.getElementById('photoSharp');
  const cardPhoto = document.getElementById('cardPhoto');
  const revealCanvas = document.getElementById('revealCanvas');
  const loaderHud = document.getElementById('loaderHud');
  const ringProgress = document.getElementById('ringProgress');
  const ringPercent = document.getElementById('ringPercent');
  const loaderStatus = document.getElementById('loaderStatus');
  const auroraCanvas = document.getElementById('auroraCanvas');
  const dustCanvas = document.getElementById('dustCanvas');
  const btnLike = document.getElementById('btnLike');
  const btnRegenerate = document.getElementById('btnRegenerate');
  const btnDownload = document.getElementById('btnDownload');
  const btnDelete = document.getElementById('btnDelete');
  const restoreWrap = document.getElementById('restoreWrap');
  const btnRestore = document.getElementById('btnRestore');
  const toastEl = document.getElementById('toast');

  const dustCtx = dustCanvas.getContext('2d');

  const RING_CIRCUMFERENCE = 2 * Math.PI * 27;
  const AURORA_PAD = 34;
  const LOAD_DURATION = 4050;
  const REVEAL_DURATION = 1650;


  let options={...initial},state='idle',isLiked=Boolean(initial.liked),destroyed=false,initialized=false;
  let raf=null,phaseElapsed=0,lastTime=null,dustFrame=null,toastTimer=null,returnFocus=false;
  const contexts=new Set(),resources=[];
  const track=(ctx,kind,value)=>{resources.push({ctx,kind,value});return value;};
  const buttons=[btnLike,btnRegenerate,btnDownload,btnDelete];
  const reduced=()=>scope.reduced();
  const running=()=>!options.paused&&!document.hidden&&!reduced();
  let gl=null,glProgram=null,glUniforms=null,fallback2dCtx=null;
  const VERT_SRC = `
    attribute vec2 a_pos;
    void main() {
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const AURORA_FRAG_SRC = `
    precision highp float;

    uniform vec2 u_res;
    uniform vec2 u_cardSize;
    uniform float u_radius;
    uniform float u_time;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = rot * p * 2.04 + vec2(13.1, 7.7);
        a *= 0.5;
      }
      return v;
    }

    float sdRoundBox(vec2 p, vec2 b, float r) {
      vec2 q = abs(p) - b + r;
      return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
    }

    float starField(vec2 uv, float scale, float time, float seed) {
      vec2 gv = uv * scale;
      vec2 id = floor(gv);
      vec2 f = fract(gv) - 0.5;
      float h = hash21(id + seed);
      if (h < 0.78) return 0.0;
      vec2 off = vec2(hash21(id * 1.7 + 3.1), hash21(id * 2.3 + 9.4)) - 0.5;
      float dist = length(f - off * 0.68);
      float size = mix(0.045, 0.11, fract(h * 17.3));
      float core = smoothstep(size, 0.0, dist);
      float twinkle = 0.52 + 0.48 * sin(time * (2.2 + fract(h * 31.1) * 3.8) + h * 62.8);
      return core * core * twinkle * mix(0.35, 1.0, fract(h * 9.7));
    }

    void main() {
      vec2 frag = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
      vec2 p = frag - u_res * 0.5;
      vec2 halfCard = u_cardSize * 0.5;
      vec2 nuv = p / u_cardSize + 0.5;

      float t = u_time;
      float waveT = clamp((t - 0.10) / 2.60, 0.0, 1.0);
      float waveEase = 1.0 - pow(1.0 - waveT, 1.25);
      float waveR = mix(-0.14, 1.68, waveEase);

      float waveIn = smoothstep(0.08, 0.42, t);
      float waveOut = 1.0 - smoothstep(2.05, 2.95, t);
      float waveStrength = waveIn * waveOut;

      vec2 origin = vec2(-0.12, -0.10);
      vec2 rel = (nuv - origin) * vec2(1.0, 0.86);
      float r = length(rel);
      vec2 dir = rel / max(r, 0.0001);

      float n1 = fbm(nuv * 2.8 + vec2(t * 0.25, -t * 0.18));
      float n2 = fbm(nuv * 5.4 - vec2(t * 0.35, t * 0.22));
      float rippleWarp = (n1 - 0.5) * 0.22 + (n2 - 0.5) * 0.08;
      float d = (r + rippleWarp) - waveR;

      float envEdge = exp(-d * d * 22.0) * waveStrength;
      float waveDisp = (sin(d * 14.0) * 0.55 + 0.72) * envEdge;
      float dispPx = waveDisp * (u_cardSize.x * 0.042);
      vec2 warpedP = p - dir * dispPx;

      float sdf = sdRoundBox(warpedP, halfCard, u_radius);
      float cardMask = 1.0 - smoothstep(-0.85, 0.85, sdf);
      if (cardMask <= 0.001) {
        gl_FragColor = vec4(0.0);
        return;
      }

      vec3 col = vec3(0.106, 0.106, 0.110);

      if (waveStrength > 0.002) {
        float arcFlow = 0.68 + 0.52 * fbm(nuv * 3.6 + vec2(-t * 0.4, t * 0.3));
        float fineSilk = 0.78 + 0.35 * sin((nuv.x * 6.5 - nuv.y * 5.2) + n1 * 5.0 - t * 2.2);

        float bTeal = exp(-pow(d - 0.15, 2.0) / 0.032);
        float bCyan = exp(-pow(d - 0.02, 2.0) / 0.014);
        float bCore = exp(-pow(d + 0.01, 2.0) / 0.0042) * fineSilk;
        float bViolet = exp(-pow(d + 0.06, 2.0) / 0.018);
        float bMagenta = exp(-pow(d + 0.14, 2.0) / 0.024);
        float bGold = exp(-pow(d + 0.21, 2.0) / 0.028) * (0.55 + 0.45 * n2);

        vec3 prism = vec3(0.0);
        prism += vec3(0.14, 0.62, 0.66) * bTeal * 0.78;
        prism += vec3(0.32, 0.86, 0.98) * bCyan * 1.05;
        prism += vec3(0.92, 0.96, 1.00) * bCore * 0.62;
        prism += vec3(0.52, 0.42, 0.98) * bViolet * 0.92;
        prism += vec3(0.92, 0.30, 0.74) * bMagenta * 0.88;
        prism += vec3(0.94, 0.58, 0.24) * bGold * 0.70;

        float wideGlow = exp(-d * d * 5.5);
        prism += mix(vec3(0.26, 0.48, 0.72), vec3(0.68, 0.28, 0.56), smoothstep(0.18, -0.22, d)) * wideGlow * 0.34;

        vec3 addCol = prism * arcFlow * waveStrength * 0.88;
        col = 1.0 - (1.0 - col) * (1.0 - clamp(addCol, 0.0, 0.95));
      }

      float wakeMask = smoothstep(0.16, -0.06, d);
      float starGlobal = smoothstep(0.25, 0.65, t) * (1.0 - smoothstep(2.75, 3.85, t));
      if (wakeMask > 0.01 && starGlobal > 0.01) {
        vec2 starUv = warpedP / u_cardSize.x + 0.5;
        float s1 = starField(starUv, 18.0, t, 1.3);
        float s2 = starField(starUv + vec2(0.17, 0.31), 34.0, t, 7.9);
        float s3 = starField(starUv + vec2(0.41, 0.13), 58.0, t, 19.4) * 0.65;
        float stars = s1 + s2 + s3;
        float crestBoost = 1.0 + 1.35 * exp(-d * d * 24.0) * waveStrength;
        vec3 starCol = mix(vec3(0.86, 0.93, 1.0), vec3(1.0, 0.92, 0.85), hash21(floor(starUv * 34.0)));
        col += starCol * stars * wakeMask * starGlobal * crestBoost * 0.85;
      }

      float rim = smoothstep(-2.4, -0.3, sdf) * (1.0 - smoothstep(-0.3, 0.7, sdf));
      col += vec3(1.0) * rim * (0.045 + 0.16 * envEdge);

      gl_FragColor = vec4(col * cardMask, cardMask);
    }
  `;

  let rgl = null;
  let rProgram = null;
  let rUniforms = null;
  let rTexture = null;
  let rTextureReady = false;

  const REVEAL_FRAG_SRC = `
    precision highp float;

    uniform sampler2D u_tex;
    uniform vec2 u_res;
    uniform vec2 u_texSize;
    uniform float u_progress;

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.5);
      return fract(p.x * p.y);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = rot * p * 2.03 + vec2(9.2, 5.4);
        a *= 0.5;
      }
      return v;
    }

    // object-fit: cover UV mapping
    vec2 coverUv(vec2 uv, vec2 res, vec2 texSize) {
      float canvasAspect = res.x / max(res.y, 1.0);
      float texAspect = texSize.x / max(texSize.y, 1.0);
      vec2 scale = vec2(1.0);
      if (canvasAspect > texAspect) {
        scale.y = texAspect / canvasAspect;
      } else {
        scale.x = canvasAspect / texAspect;
      }
      return (uv - 0.5) * scale + 0.5;
    }

    void main() {
      vec2 uv = vec2(gl_FragCoord.x / u_res.x, 1.0 - gl_FragCoord.y / u_res.y);
      vec2 baseUv = coverUv(uv, u_res, u_texSize);
      float p = clamp(u_progress, 0.0, 1.0);

      // Organic diagonal + cloud-noise focus wave sweeping top-left -> face -> bottom-right
      float cloud = fbm(uv * 2.8 + vec2(0.4, -p * 0.45));
      float cloudFine = fbm(uv * 5.2 - vec2(p * 0.3, 0.7));
      float waveField = uv.x * 0.44 + uv.y * 0.72 + (cloud - 0.5) * 0.42 + (cloudFine - 0.5) * 0.14;

      // Smooth ease-out front progression
      float easeP = 1.0 - pow(1.0 - p, 1.9);
      float focusFront = mix(-0.48, 1.62, easeP);

      // Continuous per-pixel optical defocus [0.0 = razor sharp, 1.0 = thick dreamy bokeh blur]
      float localBlur = smoothstep(focusFront - 0.46, focusFront + 0.34, waveField);

      // Global initial soft-focus floor so the entire photo begins deeply blurred then pulls into focus
      float globalFloor = (1.0 - smoothstep(0.0, 0.45, p)) * 0.65;
      float blurAmt = clamp(max(localBlur, globalFloor), 0.0, 1.0);

      // Slightly zoom out (1.035 -> 1.0) as the lens locks into focus
      float zoom = 1.0 + blurAmt * 0.032;
      vec2 sampleCenter = (baseUv - 0.5) / zoom + 0.5;

      // Golden-angle Vogel disk optical bokeh sampling (28 taps) with continuous variable radius!
      vec3 col = vec3(0.0);
      float totalW = 0.0;
      float maxRadius = 0.092; // ~32-36px optical blur at blurAmt = 1.0
      float rad = blurAmt * blurAmt * maxRadius + blurAmt * 0.012;
      vec2 aspectFix = vec2(1.0, u_res.x / max(u_res.y, 1.0));
      float rotSeed = hash21(gl_FragCoord.xy * 0.5) * 6.28318;

      if (rad < 0.0005) {
        col = texture2D(u_tex, clamp(sampleCenter, 0.001, 0.999)).rgb;
      } else {
        const int TAPS = 28;
        for (int i = 0; i < TAPS; i++) {
          float fi = (float(i) + 0.5) / float(TAPS);
          float rTap = sqrt(fi) * rad;
          float theta = float(i) * 2.3999632 + rotSeed;
          vec2 off = vec2(cos(theta), sin(theta)) * rTap * aspectFix;
          // Slight chromatic softening at heavy blur edges
          vec2 sUv = clamp(sampleCenter + off, 0.002, 0.998);
          float w = 1.0 - 0.35 * fi;
          col += texture2D(u_tex, sUv).rgb * w;
          totalW += w;
        }
        col /= max(totalW, 0.0001);
      }

      // Dreamy dark atmospheric veil in heavily blurred zones (matches reveal_16frames.png)
      vec3 darkBase = vec3(0.106, 0.106, 0.110);
      vec3 mistTint = mix(vec3(0.18, 0.16, 0.22), vec3(0.32, 0.35, 0.42), cloud);
      col = mix(col, mix(col * 0.72, mistTint, 0.36), blurAmt * 0.68);

      // Smooth fade in from dark loading surface (#1b1b1b) at the very start of reveal
      float fadeIn = smoothstep(0.0, 0.22, p);
      col = mix(darkBase, col, fadeIn);

      gl_FragColor = vec4(col, fadeIn);
    }
  `;

  function compileShader(ctx, type, src) {
    const sh = track(ctx,'shader',ctx.createShader(type));
    ctx.shaderSource(sh, src);
    ctx.compileShader(sh);
    if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
      
      return null;
    }
    return sh;
  }

  function initWebGLAurora() {
    try {
      gl = auroraCanvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
      if (gl) contexts.add(gl);
      if (!gl) {
        fallback2dCtx = auroraCanvas.getContext('2d');
        return;
      }
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, AURORA_FRAG_SRC);
      if (!vs || !fs) {
        gl = null;
        fallback2dCtx = auroraCanvas.getContext('2d');
        return;
      }
      glProgram = track(gl,'program',gl.createProgram());
      gl.attachShader(glProgram, vs);
      gl.attachShader(glProgram, fs);
      gl.linkProgram(glProgram);
      if (!gl.getProgramParameter(glProgram, gl.LINK_STATUS)) {
        gl = null;
        fallback2dCtx = auroraCanvas.getContext('2d');
        return;
      }
      const buf = track(gl,'buffer',gl.createBuffer());
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const aPos = gl.getAttribLocation(glProgram, 'a_pos');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      glUniforms = {
        res: gl.getUniformLocation(glProgram, 'u_res'),
        cardSize: gl.getUniformLocation(glProgram, 'u_cardSize'),
        radius: gl.getUniformLocation(glProgram, 'u_radius'),
        time: gl.getUniformLocation(glProgram, 'u_time')
      };
    } catch {
      gl = null;
      fallback2dCtx = auroraCanvas.getContext('2d');
    }
  }

  function uploadRevealTexture() {
    if (!rgl || !cardPhoto.complete || !cardPhoto.naturalWidth) return;
    if (!rTexture) {
      rTexture = track(rgl,'texture',rgl.createTexture());
    }
    rgl.bindTexture(rgl.TEXTURE_2D, rTexture);
    rgl.texParameteri(rgl.TEXTURE_2D, rgl.TEXTURE_WRAP_S, rgl.CLAMP_TO_EDGE);
    rgl.texParameteri(rgl.TEXTURE_2D, rgl.TEXTURE_WRAP_T, rgl.CLAMP_TO_EDGE);
    rgl.texParameteri(rgl.TEXTURE_2D, rgl.TEXTURE_MIN_FILTER, rgl.LINEAR);
    rgl.texParameteri(rgl.TEXTURE_2D, rgl.TEXTURE_MAG_FILTER, rgl.LINEAR);
    rgl.texImage2D(rgl.TEXTURE_2D, 0, rgl.RGBA, rgl.RGBA, rgl.UNSIGNED_BYTE, cardPhoto);
    rTextureReady = true;
  }

  function initWebGLReveal() {
    try {
      rgl = revealCanvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: true });
      if (rgl) contexts.add(rgl);
      if (!rgl) return;
      const vs = compileShader(rgl, rgl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(rgl, rgl.FRAGMENT_SHADER, REVEAL_FRAG_SRC);
      if (!vs || !fs) {
        rgl = null;
        return;
      }
      rProgram = track(rgl,'program',rgl.createProgram());
      rgl.attachShader(rProgram, vs);
      rgl.attachShader(rProgram, fs);
      rgl.linkProgram(rProgram);
      if (!rgl.getProgramParameter(rProgram, rgl.LINK_STATUS)) {
        rgl = null;
        return;
      }
      const buf = track(rgl,'buffer',rgl.createBuffer());
      rgl.bindBuffer(rgl.ARRAY_BUFFER, buf);
      rgl.bufferData(rgl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), rgl.STATIC_DRAW);
      const aPos = rgl.getAttribLocation(rProgram, 'a_pos');
      rgl.enableVertexAttribArray(aPos);
      rgl.vertexAttribPointer(aPos, 2, rgl.FLOAT, false, 0, 0);

      rUniforms = {
        tex: rgl.getUniformLocation(rProgram, 'u_tex'),
        res: rgl.getUniformLocation(rProgram, 'u_res'),
        texSize: rgl.getUniformLocation(rProgram, 'u_texSize'),
        progress: rgl.getUniformLocation(rProgram, 'u_progress')
      };

      if (cardPhoto.complete && cardPhoto.naturalWidth) {
        uploadRevealTexture();
      } else {
        on(cardPhoto,'load',uploadRevealTexture);
      }
    } catch {
      rgl = null;
    }
  }

  function renderAuroraFrame(elapsedMs) {
    const rect = rectOf(cardShell);
    const w = rect.width;
    const h = rect.height;
    if (w <= 0 || h <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = w * 0.058;

    if (gl && glProgram && glUniforms) {
      gl.viewport(0, 0, auroraCanvas.width, auroraCanvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(glProgram);
      gl.uniform2f(glUniforms.res, auroraCanvas.width, auroraCanvas.height);
      gl.uniform2f(glUniforms.cardSize, w * dpr, h * dpr);
      gl.uniform1f(glUniforms.radius, r * dpr);
      gl.uniform1f(glUniforms.time, elapsedMs / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    } else if (fallback2dCtx) {
      const aw = w + AURORA_PAD * 2;
      const ah = h + AURORA_PAD * 2;
      fallback2dCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fallback2dCtx.clearRect(0, 0, aw, ah);
      fallback2dCtx.fillStyle = '#1b1b1b';
      fallback2dCtx.beginPath();
      fallback2dCtx.roundRect(AURORA_PAD, AURORA_PAD, w, h, r);
      fallback2dCtx.fill();
    }
  }

  function clearAuroraCanvas() {
    if (gl) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else if (fallback2dCtx) {
      fallback2dCtx.clearRect(0, 0, auroraCanvas.width, auroraCanvas.height);
    }
  }

  function clearRevealCanvas() {
    if (rgl) {
      rgl.clearColor(0, 0, 0, 0);
      rgl.clear(rgl.COLOR_BUFFER_BIT);
    }
    revealCanvas.style.opacity = '0';
  }

  function hash2(x, y) {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  }

  function valueNoise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  function fbm2D(x, y) {
    return (
      0.56 * valueNoise(x, y) +
      0.28 * valueNoise(x * 2.07 + 11.3, y * 2.07 + 4.7) +
      0.16 * valueNoise(x * 4.13 + 27.1, y * 4.13 + 19.4)
    );
  }


  function showToast(message) {
    toastEl.textContent=message;toastEl.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer=window.setTimeout(()=>{if(!destroyed)toastEl.classList.remove('is-visible');},1700);
  }
  function stopFrame(){if(raf!==null)cancelAnimationFrame(raf);raf=null;lastTime=null;}
  function clearDust(){dustFrame=null;root.dataset.particles='0';dustCtx.clearRect(0,0,dustCanvas.width,dustCanvas.height);}
  function setState(next,notify=true){
    state=next;root.dataset.phase=state;phaseElapsed=0;lastTime=null;
    const ready=state==='ready',gone=state==='gone';
    card.tabIndex=ready?0:-1;card.inert=!ready;
    card.setAttribute('aria-busy',String(state==='loading'||state==='revealing'));
    buttons.forEach((button,index)=>{button.disabled=!ready;button.tabIndex=ready&&index===0?0:-1;});
    restoreWrap.inert=!gone;restoreWrap.setAttribute('aria-hidden',String(!gone));
    restoreWrap.classList.toggle('is-visible',gone);
    if(notify)options.onPhaseChange?.(state);
  }
  function resizeCanvases(){
    if(destroyed)return;
    const width = root.clientWidth;
    cardShell.style.aspectRatio = width + '/' + root.clientHeight;
    root.style.setProperty('--card-width',width+'px');
    const rect=rectOf(cardShell),dpr=Math.min(window.devicePixelRatio||1,2);
    const cw=Math.max(1,Math.round(rect.width)),ch=Math.max(1,Math.round(rect.height));
    const aw=cw+AURORA_PAD*2,ah=ch+AURORA_PAD*2;
    auroraCanvas.style.width=aw+'px';auroraCanvas.style.height=ah+'px';
    auroraCanvas.width=Math.round(aw*dpr);auroraCanvas.height=Math.round(ah*dpr);
    revealCanvas.width=Math.round(cw*dpr);revealCanvas.height=Math.round(ch*dpr);
    const vw=Math.max(1,Math.round(root.clientWidth)),vh=Math.max(1,Math.round(root.clientHeight));
    if(dustCanvas.width!==vw||dustCanvas.height!==vh){dustCanvas.width=vw;dustCanvas.height=vh;}
    // Pixel samples belong to the old geometry; finish an interrupted deletion cleanly.
    if(state==='dusting'){finishGone();return;}
    renderCurrent();
  }
  function finishReady(notify=true){
    stopFrame();clearDust();clearRevealCanvas();clearAuroraCanvas();
    auroraCanvas.style.opacity='0';photoSharp.style.opacity='1';photoSharp.style.filter='none';
    loaderHud.classList.add('is-hidden');card.classList.remove('is-hidden','is-touch-open');card.classList.add('is-ready');
    setState('ready',notify);
    if(returnFocus){returnFocus=false;card.focus({preventScroll:true});}
  }
  function finishGone(notify=true){
    stopFrame();clearDust();clearRevealCanvas();clearAuroraCanvas();auroraCanvas.style.opacity='0';
    card.classList.remove('is-ready','is-touch-open');card.classList.add('is-hidden');loaderHud.classList.add('is-hidden');
    setState('gone',notify);
    if(returnFocus){returnFocus=false;btnRestore.focus({preventScroll:true});}
  }
  function startGenerationSequence(notify=true){
    if(destroyed||!initialized)return;
    stopFrame();clearDust();clearRevealCanvas();setState('loading',notify);
    card.classList.remove('is-hidden','is-ready','is-touch-open');loaderHud.classList.remove('is-hidden');
    auroraCanvas.style.opacity='1';photoSharp.style.opacity='0';photoSharp.style.filter='none';
    if(reduced()){finishReady(notify);return;}
    renderCurrent();schedule();
  }
  function beginPhotoReveal(){
    setState('revealing');if(rgl&&!rTextureReady)uploadRevealTexture();revealCanvas.style.opacity='1';renderCurrent();
  }
  function renderReveal(p){
    if (p > 0.1 && !loaderHud.classList.contains('is-hidden')) {
      loaderHud.classList.add('is-hidden');
    }

    if (rgl && rProgram && rUniforms && rTextureReady) {
      rgl.viewport(0, 0, revealCanvas.width, revealCanvas.height);
      rgl.clearColor(0, 0, 0, 0);
      rgl.clear(rgl.COLOR_BUFFER_BIT);
      rgl.useProgram(rProgram);
      rgl.activeTexture(rgl.TEXTURE0);
      rgl.bindTexture(rgl.TEXTURE_2D, rTexture);
      rgl.uniform1i(rUniforms.tex, 0);
      rgl.uniform2f(rUniforms.res, revealCanvas.width, revealCanvas.height);
      rgl.uniform2f(rUniforms.texSize, cardPhoto.naturalWidth || 720, cardPhoto.naturalHeight || 948);
      rgl.uniform1f(rUniforms.progress, p);
      rgl.drawArrays(rgl.TRIANGLES, 0, 6);
    } else {
      // Fallback smooth CSS blur-to-sharp if WebGL unavailable
      photoSharp.style.opacity = Math.min(1, p / 0.35).toFixed(3);
      const blurPx = (1 - p) * 28;
      photoSharp.style.filter = blurPx > 0.1 ? `blur(${blurPx.toFixed(1)}px)` : 'none';
    }

    if (p > 0.35) {
      auroraCanvas.style.opacity = Math.max(0, 1 - (p - 0.35) / 0.3).toFixed(3);
    }


  }
  function renderCurrent(){
    if(!initialized||destroyed)return;
    root.dataset.time=phaseElapsed.toFixed(1);
    if(state==='loading'){
      const u=Math.min(1,phaseElapsed/LOAD_DURATION);
      const pct=u>=1?99:Math.min(99,Math.round(100*(1-Math.pow(1-u,2.05))));
      ringPercent.textContent=pct+'%';ringProgress.style.strokeDashoffset=String(RING_CIRCUMFERENCE*(1-pct/100));
      loaderStatus.textContent=pct<70?'Processing...':'Generating...';renderAuroraFrame(phaseElapsed);
    }else if(state==='revealing')renderReveal(Math.min(1,phaseElapsed/REVEAL_DURATION));
  }
  function tick(now){
    raf=null;if(destroyed||!running())return;
    const dt=lastTime===null?0:Math.max(0,now-lastTime);lastTime=now;phaseElapsed+=dt;
    renderCurrent();
    if(state==='loading'&&phaseElapsed>=LOAD_DURATION)beginPhotoReveal();
    else if(state==='revealing'&&phaseElapsed>=REVEAL_DURATION)finishReady();
    else if(state==='dusting'&&dustFrame){root.dataset.time=phaseElapsed.toFixed(1);if(!dustFrame(phaseElapsed/1000,Math.min(.04,dt/1000)))finishGone();}
    schedule();
  }
  function schedule(){if(!destroyed&&initialized&&running()&&['loading','revealing','dusting'].includes(state)&&raf===null)raf=requestAnimationFrame(tick);}
  function triggerDustDisintegration(focus=false){
    if(destroyed||state!=='ready')return;
    returnFocus=focus;stopFrame();setState('dusting');
    if(reduced()){finishGone();return;}
    const vw = Math.max(1, Math.round(root.clientWidth));
    const vh = Math.max(1, Math.round(root.clientHeight));
    dustCanvas.width = vw;
    dustCanvas.height = vh;

    const canvasRect = rectOf(dustCanvas);
    const rect = rectOf(card);
    const cw = Math.max(1, Math.round(rect.width));
    const ch = Math.max(1, Math.round(rect.height));
    const ox = Math.round(rect.left - canvasRect.left);
    const oy = Math.round(rect.top - canvasRect.top);
    const radius = cw * 0.058;

    card.classList.remove('is-ready', 'is-touch-open');

    const off = document.createElement('canvas');
    off.width = cw;
    off.height = ch;
    const octx = off.getContext('2d');

    octx.beginPath();
    octx.moveTo(radius, 0);
    octx.lineTo(cw - radius, 0);
    octx.quadraticCurveTo(cw, 0, cw, radius);
    octx.lineTo(cw, ch - radius);
    octx.quadraticCurveTo(cw, ch, cw - radius, ch);
    octx.lineTo(radius, ch);
    octx.quadraticCurveTo(0, ch, 0, ch - radius);
    octx.lineTo(0, radius);
    octx.quadraticCurveTo(0, 0, radius, 0);
    octx.closePath();
    octx.clip();

    const iw = cardPhoto.naturalWidth || cw;
    const ih = cardPhoto.naturalHeight || ch;
    const scale = Math.max(cw / iw, ch / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    octx.drawImage(cardPhoto, (cw - dw) / 2, (ch - dh) / 2, dw, dh);

    const imgData = octx.getImageData(0, 0, cw, ch).data;

    const step = 2;
    const maxCount = Math.ceil(cw / step) * Math.ceil(ch / step);

    const pxArr = new Float32Array(maxCount);
    const pyArr = new Float32Array(maxCount);
    const vxArr = new Float32Array(maxCount);
    const vyArr = new Float32Array(maxCount);
    const detachArr = new Float32Array(maxCount);
    const lifeArr = new Float32Array(maxCount);
    const seedArr = new Float32Array(maxCount);
    const rArr = new Uint8Array(maxCount);
    const gArr = new Uint8Array(maxCount);
    const bArr = new Uint8Array(maxCount);

    let count = 0;
    for (let y = 0; y < ch; y += step) {
      const ny = y / ch;
      for (let x = 0; x < cw; x += step) {
        const idx = (y * cw + x) * 4;
        if (imgData[idx + 3] < 40) continue;

        const nx = x / cw;
        const nVal = fbm2D(nx * 4.2, ny * 5.0);
        const diag = nx * 0.68 + ny * 0.32;
        const jitter = (Math.random() - 0.5) * 0.16;
        const detachT = Math.max(0.06, 0.06 + diag * 0.72 + nVal * 0.30 + jitter);

        pxArr[count] = ox + x;
        pyArr[count] = oy + y;

        const angle = -Math.PI * 0.52 + (nx - 0.5) * 0.42 + (Math.random() - 0.5) * 0.65;
        const speed = 26 + Math.random() * 64 + (1 - ny) * 28;
        vxArr[count] = Math.cos(angle) * speed * 0.52;
        vyArr[count] = Math.sin(angle) * speed - 16;

        detachArr[count] = detachT;
        lifeArr[count] = 1.25 + Math.random() * 1.05;
        seedArr[count] = Math.random() * Math.PI * 2;

        rArr[count] = imgData[idx];
        gArr[count] = imgData[idx + 1];
        bArr[count] = imgData[idx + 2];
        count++;
      }
    }

    dustCtx.clearRect(0, 0, vw, vh);
    dustCtx.drawImage(off, ox, oy);
    card.classList.add('is-hidden');

    const frameBuf = dustCtx.createImageData(vw, vh);
    const bufData = frameBuf.data;

    root.dataset.particles=String(count);
    dustFrame=(elapsed,dt)=>{
      bufData.fill(0);

      let alive = 0;

      for (let i = 0; i < count; i++) {
        const age = elapsed - detachArr[i];
        let x = pxArr[i];
        let y = pyArr[i];
        let alpha = 255;
        let r = rArr[i];
        let g = gArr[i];
        let b = bArr[i];

        if (age > 0) {
          const normAge = age / lifeArr[i];
          if (normAge >= 1) continue;

          const swirl = Math.sin(elapsed * 3.0 + seedArr[i] + y * 0.016);
          vxArr[i] += swirl * 20 * dt;
          vyArr[i] -= 30 * dt;
          vxArr[i] *= 0.986;
          vyArr[i] *= 0.992;

          x += vxArr[i] * dt;
          y += vyArr[i] * dt;
          pxArr[i] = x;
          pyArr[i] = y;

          const ash = Math.min(0.62, normAge * 0.72);
          const lum = (r * 0.299 + g * 0.587 + b * 0.114) * 0.86;
          r = (r * (1 - ash) + lum * ash) | 0;
          g = (g * (1 - ash) + lum * ash) | 0;
          b = (b * (1 - ash) + lum * ash) | 0;

          const fade = 1 - Math.pow(normAge, 1.65);
          alpha = (fade * 250) | 0;
        }

        alive++;

        const ix = x | 0;
        const iy = y | 0;
        if (ix < 0 || iy < 0 || ix >= vw - 2 || iy >= vh - 2) continue;

        const drawSize = age > 0.42 ? 1 : 2;

        for (let dy = 0; dy < drawSize; dy++) {
          const rowOffset = (iy + dy) * vw;
          for (let dx = 0; dx < drawSize; dx++) {
            const p = (rowOffset + ix + dx) * 4;
            if (alpha >= bufData[p + 3]) {
              bufData[p] = r;
              bufData[p + 1] = g;
              bufData[p + 2] = b;
              bufData[p + 3] = alpha;
            }
          }
        }
      }

      dustCtx.putImageData(frameBuf, 0, 0);


      return alive>0&&elapsed<3.4;
    };
    schedule();
  }
  function syncLiked(){btnLike.classList.toggle('is-liked',isLiked);btnLike.setAttribute('aria-pressed',String(isLiked));}
  function syncPlayback(){
    if(destroyed)return;
    root.dataset.paused=String(Boolean(options.paused)||document.hidden);root.dataset.reduced=String(reduced());
    stopFrame();
    if(reduced()&&initialized){if(state==='dusting')finishGone();else if(state==='loading'||state==='revealing')finishReady();}
    schedule();
  }
  buttons.forEach((button,index)=>{
    on(button,'click',event=>{
      event.stopPropagation();if(destroyed||state!=='ready')return;
      if(index===0){isLiked=!isLiked;syncLiked();options.onLikeChange?.(isLiked);showToast(isLiked?'Added to favorites':'Removed from favorites');}
      else if(index===1){returnFocus=event.isTrusted;startGenerationSequence();}
      else if(index===2){
        if(options.onDownload)options.onDownload(cardPhoto.src);
        else{const link=document.createElement('a');link.href=cardPhoto.src;link.download='portrait.jpg';document.body.appendChild(link);link.click();link.remove();}
        showToast('Download requested');
      }else triggerDustDisintegration(event.isTrusted);
    });
    on(button,'keydown',event=>{
      if(destroyed||state!=='ready')return;
      let next=index;
      if(event.key==='ArrowDown'||event.key==='ArrowRight')next=(index+1)%4;
      else if(event.key==='ArrowUp'||event.key==='ArrowLeft')next=(index+3)%4;
      else if(event.key==='Home')next=0;else if(event.key==='End')next=3;else if(event.key==='Escape'){card.classList.remove('is-touch-open');card.focus();return;}else return;
      event.preventDefault();buttons.forEach((node,i)=>node.tabIndex=i===next?0:-1);buttons[next].focus();
    });
  });
  on(card,'click',()=>{if(!destroyed&&state==='ready')card.classList.toggle('is-touch-open');});
  on(card,'keydown',event=>{
    if(destroyed||state!=='ready'||event.target!==card)return;
    if(['Enter',' ','ArrowDown','ArrowRight'].includes(event.key)){event.preventDefault();card.classList.add('is-touch-open');buttons.find(node=>node.tabIndex===0)?.focus();}
    if(event.key==='Escape')card.classList.remove('is-touch-open');
  });
  on(btnRestore,'click',event=>{if(destroyed||state!=='gone')return;returnFocus=event.isTrusted;startGenerationSequence();});
  on(document,'visibilitychange',syncPlayback);
  const media=scope.matchMedia('(prefers-reduced-motion:reduce)');on(media,'change',syncPlayback);
  const observer=new scope.ResizeObserver(resizeCanvases);observer.observe(root);
  function initialize(){
    if(destroyed||initialized||!cardPhoto.naturalWidth)return;
    initialized=true;initWebGLAurora();initWebGLReveal();resizeCanvases();
    root.dataset.renderer=gl&&rgl?'webgl':'fallback';root.dataset.ready='true';
    if (options.dissolve) {
      finishReady(false);
      triggerDustDisintegration();
    } else {
      startGenerationSequence();
    }
    syncPlayback();
  }
  on(cardPhoto,'load',initialize);
  on(cardPhoto,'error',()=>{if(!destroyed){root.dataset.error='image';loaderStatus.textContent='Image unavailable';}});
  cardPhoto.alt = '';
  cardPhoto.src = options.src;
  syncLiked();setState('idle',false);initialize();
  return {
    update(next={}){
      if(destroyed)return;options={...options,...next};
      if(Object.hasOwn(next,'liked')){isLiked=Boolean(next.liked);syncLiked();}
      if(initialized&&['loading','ready','gone'].includes(next.phase)){
        returnFocus=false;if(next.phase==='loading')startGenerationSequence(false);else if(next.phase==='ready')finishReady(false);else finishGone(false);
      }
      syncPlayback();
    },
    destroy(){
      if(destroyed)return;destroyed=true;stopFrame();window.clearTimeout(toastTimer);observer.disconnect();dustFrame=null;
      root.getAnimations({subtree:true}).forEach(animation=>animation.cancel());
      for(const {ctx,kind,value} of resources)ctx['delete'+kind[0].toUpperCase()+kind.slice(1)](value);
      resources.length=0;for(const ctx of contexts)ctx.getExtension('WEBGL_lose_context')?.loseContext();contexts.clear();
      [dustCanvas,revealCanvas,auroraCanvas].forEach(canvas=>{canvas.width=1;canvas.height=1;});
    },
  };
}

export function mountImageDustDisintegration(target,options={}){
  const surface=createSurface(target,{"markup":"\n  <main class=\"stage\" id=\"imageDustDisintegration\">\n    <canvas id=\"dustCanvas\" aria-hidden=\"true\"></canvas>\n\n    <div class=\"card-shell\" id=\"cardShell\">\n      <canvas id=\"auroraCanvas\" aria-hidden=\"true\"></canvas>\n\n      <section class=\"card\" id=\"card\" role=\"group\" aria-label=\"Portrait card. Press Enter for image actions\" tabindex=\"-1\" inert>\n        <div class=\"photo-sharp\" id=\"photoSharp\">\n          <img id=\"cardPhoto\"  alt=\"Portrait in olive puffer jacket against mountains\" />\n        </div>\n\n        <canvas id=\"revealCanvas\" aria-hidden=\"true\"></canvas>\n\n        <div class=\"loader-hud\" id=\"loaderHud\" aria-live=\"polite\">\n          <div class=\"ring-wrap\">\n            <svg class=\"ring-svg\" viewBox=\"0 0 60 60\" aria-hidden=\"true\">\n              <circle class=\"ring-track\" cx=\"30\" cy=\"30\" r=\"27\"></circle>\n              <circle class=\"ring-progress\" id=\"ringProgress\" cx=\"30\" cy=\"30\" r=\"27\"></circle>\n            </svg>\n            <span class=\"ring-percent\" id=\"ringPercent\">0%</span>\n          </div>\n          <span class=\"loader-status\" id=\"loaderStatus\">Processing...</span>\n        </div>\n\n        <div class=\"action-stack\" id=\"actionStack\" role=\"toolbar\" aria-label=\"Image actions\" aria-orientation=\"vertical\">\n          <button class=\"action-btn\" disabled tabindex=\"-1\" id=\"btnLike\" data-action=\"like\" type=\"button\" title=\"Like\" aria-label=\"Like image\" aria-pressed=\"false\">\n            <svg class=\"icon-stroke\" viewBox=\"0 0 24 24\" aria-hidden=\"true\">\n              <path d=\"M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572\" />\n            </svg>\n          </button>\n          <button class=\"action-btn\" disabled tabindex=\"-1\" id=\"btnRegenerate\" data-action=\"regenerate\" type=\"button\" title=\"Replay\" aria-label=\"Replay image loading\">\n            <svg class=\"icon-stroke\" viewBox=\"0 0 24 24\" aria-hidden=\"true\">\n              <path d=\"M4.5 12a7.5 7.5 0 1 0 2.3 -5.4L4.5 8.8\" />\n              <path d=\"M4.5 4.8v4h4\" />\n            </svg>\n          </button>\n          <button class=\"action-btn\" disabled tabindex=\"-1\" id=\"btnDownload\" data-action=\"download\" type=\"button\" title=\"Download\" aria-label=\"Download image\">\n            <svg class=\"icon-stroke\" viewBox=\"0 0 24 24\" aria-hidden=\"true\">\n              <path d=\"M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2\" />\n              <path d=\"M7.5 11.5l4.5 4.5l4.5 -4.5\" />\n              <path d=\"M12 4.5v11.5\" />\n            </svg>\n          </button>\n          <button class=\"action-btn\" disabled tabindex=\"-1\" id=\"btnDelete\" data-action=\"delete\" type=\"button\" title=\"Delete\" aria-label=\"Delete image into dust\">\n            <svg class=\"icon-solid\" viewBox=\"0 0 24 24\" aria-hidden=\"true\">\n              <path d=\"M9.5 3a2.5 2.5 0 0 0 -2.45 2h-2.55a1 1 0 1 0 0 2h15a1 1 0 1 0 0 -2h-2.55a2.5 2.5 0 0 0 -2.45 -2h-5zm-1.1 2a1 1 0 0 1 1.1 -.6h5a1 1 0 0 1 1.1 .6h-7.2z\" />\n              <path d=\"M6.2 8.5l.9 10.6a2.2 2.2 0 0 0 2.19 1.9h5.42a2.2 2.2 0 0 0 2.19 -1.9l.9 -10.6h-11.6zm4.3 2.5a.9 .9 0 0 1 .9 .9v5.2a.9 .9 0 0 1 -1.8 0v-5.2a.9 .9 0 0 1 .9 -.9zm3 0a.9 .9 0 0 1 .9 .9v5.2a.9 .9 0 0 1 -1.8 0v-5.2a.9 .9 0 0 1 .9 -.9z\" />\n            </svg>\n          </button>\n        </div>\n      </section>\n    </div>\n\n    <div class=\"restore-wrap\" id=\"restoreWrap\" inert aria-hidden=\"true\">\n      <button class=\"restore-btn\" id=\"btnRestore\" type=\"button\">\n        <svg viewBox=\"0 0 24 24\" aria-hidden=\"true\">\n          <path d=\"M4.5 12a7.5 7.5 0 1 0 2.3 -5.4L4.5 8.8\" />\n          <path d=\"M4.5 4.8v4h4\" />\n        </svg>\n        <span>Replay image</span>\n      </button>\n    </div>\n\n    <div class=\"toast\" id=\"toast\" role=\"status\" aria-live=\"polite\"></div>\n  </main>\n\n  ","css":"    :root {\n      --bg-color: #131313;\n      --dot-color: #292929;\n      --dot-spacing: 24px;\n      --card-bg: #1b1b1b;\n      --card-width: 344px;\n      --card-radius: calc(var(--card-width) * 0.058);\n      --text-primary: #ffffff;\n    }\n\n    * {\n      box-sizing: border-box;\n      margin: 0;\n      padding: 0;\n    }\n\n    html, body {\n      width: 100%;\n      height: 100%;\n      overflow: hidden;\n      background-color: var(--bg-color);\n      background-image: radial-gradient(circle, var(--dot-color) 1.15px, transparent 1.25px);\n      background-size: var(--dot-spacing) var(--dot-spacing);\n      background-position: center center;\n      font-family: -apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Inter\", \"Segoe UI\", Roboto, Helvetica, Arial, sans-serif;\n      color: var(--text-primary);\n      -webkit-font-smoothing: antialiased;\n      user-select: none;\n    }\n\n    .stage {\n      position: relative;\n      width: 100%;\n      height: var(--motion-height,100dvh);\n      display: flex;\n      align-items: center;\n      justify-content: center;\n    }\n\n    #dustCanvas {\n      position: absolute;\n      inset: 0;\n      width: 100%;\n      height: 100%;\n      pointer-events: none;\n      z-index: 30;\n    }\n\n    .card-shell {\n      position: relative;\n      width: var(--card-width);\n      aspect-ratio: 900 / 1184;\n      display: flex;\n      align-items: center;\n      justify-content: center;\n      z-index: 10;\n    }\n\n    #auroraCanvas {\n      position: absolute;\n      left: 50%;\n      top: 50%;\n      transform: translate(-50%, -50%);\n      pointer-events: none;\n      z-index: 12;\n      transition: opacity 0.35s ease;\n    }\n\n    .card {\n      position: relative;\n      width: 100%;\n      height: 100%;\n      border-radius: var(--card-radius);\n      overflow: hidden;\n      background: transparent;\n      z-index: 14;\n    }\n\n    .card.is-hidden {\n      visibility: hidden;\n      pointer-events: none;\n    }\n\n    .photo-sharp {\n      position: absolute;\n      inset: 0;\n      width: 100%;\n      height: 100%;\n      opacity: 0;\n    }\n\n    .photo-sharp img {\n      display: block;\n      width: 100%;\n      height: 100%;\n      object-fit: cover;\n      pointer-events: none;\n      -webkit-user-drag: none;\n    }\n\n    /* WebGL continuous spatially-varying optical blur-to-focus reveal canvas */\n    #revealCanvas {\n      position: absolute;\n      inset: 0;\n      width: 100%;\n      height: 100%;\n      pointer-events: none;\n      z-index: 15;\n    }\n\n    .loader-hud {\n      position: absolute;\n      inset: 0;\n      display: flex;\n      flex-direction: column;\n      align-items: center;\n      justify-content: center;\n      gap: 16px;\n      z-index: 16;\n      pointer-events: none;\n      transition: opacity 0.45s ease, transform 0.45s ease;\n    }\n\n    .loader-hud.is-hidden {\n      opacity: 0;\n      transform: scale(0.95);\n    }\n\n    .ring-wrap {\n      position: relative;\n      width: 62px;\n      height: 62px;\n      display: flex;\n      align-items: center;\n      justify-content: center;\n    }\n\n    .ring-svg {\n      width: 100%;\n      height: 100%;\n      transform: rotate(-90deg);\n    }\n\n    .ring-track {\n      fill: none;\n      stroke: rgba(255, 255, 255, 0.14);\n      stroke-width: 2.5;\n    }\n\n    .ring-progress {\n      fill: none;\n      stroke: #ffffff;\n      stroke-width: 2.6;\n      stroke-linecap: round;\n      stroke-dasharray: 169.646;\n      stroke-dashoffset: 169.646;\n      filter: drop-shadow(0 0 4px rgba(255, 255, 255, 0.25));\n    }\n\n    .ring-percent {\n      position: absolute;\n      font-size: 13.5px;\n      font-weight: 500;\n      letter-spacing: -0.01em;\n      font-variant-numeric: tabular-nums;\n      color: rgba(255, 255, 255, 0.94);\n    }\n\n    .loader-status {\n      font-size: 14px;\n      font-weight: 450;\n      letter-spacing: 0.01em;\n      background: linear-gradient(\n        90deg,\n        rgba(255, 255, 255, 0.42) 0%,\n        rgba(255, 255, 255, 0.42) 34%,\n        rgba(255, 255, 255, 0.96) 50%,\n        rgba(255, 255, 255, 0.42) 66%,\n        rgba(255, 255, 255, 0.42) 100%\n      );\n      background-size: 240% 100%;\n      -webkit-background-clip: text;\n      background-clip: text;\n      color: transparent;\n      animation: textShimmer 1.8s linear infinite;\n    }\n\n    @keyframes textShimmer {\n      0% { background-position: 120% 0; }\n      100% { background-position: -120% 0; }\n    }\n\n    /* Right-side crystal-clear Liquid Glass action stack */\n    .action-stack {\n      position: absolute;\n      right: 14px;\n      bottom: 18px;\n      display: flex;\n      flex-direction: column;\n      gap: 12px;\n      z-index: 18;\n      pointer-events: none;\n    }\n\n    .card.is-ready:hover .action-stack,\n    .card.is-ready:focus-within .action-stack,\n    .card.is-ready.is-touch-open .action-stack {\n      pointer-events: auto;\n    }\n\n    .action-btn {\n      position: relative;\n      width: 44px;\n      height: 44px;\n      border-radius: 50%;\n      background-color: rgba(255, 255, 255, 0.05);\n      border: 1px solid rgba(255, 255, 255, 0.36);\n      backdrop-filter: blur(6px) saturate(135%);\n      -webkit-backdrop-filter: blur(6px) saturate(135%);\n      box-shadow:\n        inset 1.2px 1.2px 2px rgba(255, 255, 255, 0.68),\n        inset -1px -1px 2px rgba(255, 255, 255, 0.34),\n        inset 0 0 12px rgba(255, 255, 255, 0.06),\n        0 4px 14px rgba(0, 0, 0, 0.16);\n      color: #ffffff;\n      display: inline-flex;\n      align-items: center;\n      justify-content: center;\n      cursor: pointer;\n      outline: none;\n      opacity: 0;\n      will-change: transform, opacity;\n      transition:\n        transform 0.34s cubic-bezier(0.22, 1.08, 0.36, 1),\n        opacity 0.22s ease,\n        background-color 0.18s ease,\n        border-color 0.18s ease;\n    }\n\n    .action-btn:nth-child(1) { transform: translate3d(0, 48px, 0) scale(0.72); }\n    .action-btn:nth-child(2) { transform: translate3d(0, 16px, 0) scale(0.82); }\n    .action-btn:nth-child(3) { transform: translate3d(0, -16px, 0) scale(0.82); }\n    .action-btn:nth-child(4) { transform: translate3d(0, -48px, 0) scale(0.72); }\n\n    .card.is-ready:hover .action-btn,\n    .card.is-ready:focus-within .action-btn,\n    .card.is-ready.is-touch-open .action-btn {\n      opacity: 1;\n      transform: translate3d(0, 0, 0) scale(1);\n    }\n\n    .card.is-ready:hover .action-btn:hover,\n    .card.is-ready.is-touch-open .action-btn:hover {\n      background-color: rgba(255, 255, 255, 0.14);\n      border-color: rgba(255, 255, 255, 0.56);\n      transform: translate3d(0, 0, 0) scale(1.06);\n    }\n\n    .card.is-ready:hover .action-btn:active,\n    .card.is-ready.is-touch-open .action-btn:active {\n      transform: translate3d(0, 0, 0) scale(0.95);\n    }\n\n    .action-btn svg {\n      width: 19px;\n      height: 19px;\n      pointer-events: none;\n      filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.18));\n    }\n\n    .action-btn .icon-stroke {\n      stroke: currentColor;\n      fill: none;\n      stroke-width: 2.1;\n      stroke-linecap: round;\n      stroke-linejoin: round;\n    }\n\n    .action-btn .icon-solid {\n      fill: currentColor;\n      stroke: none;\n    }\n\n    .action-btn.is-liked {\n      color: #ff5c7a;\n      background-color: rgba(255, 92, 122, 0.16);\n      border-color: rgba(255, 130, 155, 0.55);\n    }\n\n    .action-btn.is-liked .icon-stroke {\n      fill: #ff5c7a;\n    }\n\n    .restore-wrap {\n      position: absolute;\n      left: 50%;\n      top: 50%;\n      transform: translate(-50%, -50%) scale(0.96);\n      z-index: 35;\n      opacity: 0;\n      pointer-events: none;\n      transition: opacity 0.45s ease, transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);\n    }\n\n    .restore-wrap.is-visible {\n      opacity: 1;\n      transform: translate(-50%, -50%) scale(1);\n      pointer-events: auto;\n    }\n\n    .restore-btn {\n      display: inline-flex;\n      align-items: center;\n      gap: 8px;\n      padding: 10px 18px;\n      border-radius: 999px;\n      border: 1px solid rgba(255, 255, 255, 0.16);\n      background: rgba(27, 27, 27, 0.86);\n      backdrop-filter: blur(10px);\n      -webkit-backdrop-filter: blur(10px);\n      color: rgba(255, 255, 255, 0.9);\n      font-size: 13px;\n      font-weight: 500;\n      letter-spacing: 0.01em;\n      cursor: pointer;\n      transition: background-color 0.2s ease, border-color 0.2s ease, transform 0.18s ease, color 0.2s ease;\n    }\n\n    .restore-btn:hover {\n      background: rgba(42, 42, 42, 0.95);\n      border-color: rgba(255, 255, 255, 0.32);\n      color: #ffffff;\n\n    }\n\n    .restore-btn:active {\n      transform: translateY(0) scale(0.97);\n    }\n\n    .restore-btn svg {\n      width: 14px;\n      height: 14px;\n      stroke: currentColor;\n      fill: none;\n      stroke-width: 2;\n      stroke-linecap: round;\n      stroke-linejoin: round;\n    }\n\n    .toast {\n      position: absolute;\n      bottom: 24px;\n      left: 50%;\n      transform: translateX(-50%) translateY(10px);\n      padding: 8px 14px;\n      border-radius: 999px;\n      background: rgba(28, 28, 28, 0.88);\n      border: 1px solid rgba(255, 255, 255, 0.12);\n      color: rgba(255, 255, 255, 0.88);\n      font-size: 12.5px;\n      pointer-events: none;\n      opacity: 0;\n      z-index: 40;\n      transition: opacity 0.25s ease, transform 0.25s ease;\n    }\n\n    .toast.is-visible {\n      opacity: 1;\n      transform: translateX(-50%) translateY(0);\n    }\n\n    .stage { background-color:var(--bg-color);background-image:radial-gradient(circle,var(--dot-color) 1.15px,transparent 1.25px);background-size:24px 24px;background-position:center;isolation:isolate;overflow:hidden; }\n    .card:focus-visible {outline:2px solid #fff;outline-offset:4px;}\n    button:focus-visible {outline:2px solid #fff;outline-offset:3px;box-shadow:0 0 0 5px #131313;}\n    [data-paused=true] .loader-status {animation-play-state:paused;}\n    [data-reduced=true] * {animation:none!important;transition:none!important;}\n\n    .restore-btn {min-height:44px;}\n\n    .ring-percent,.loader-status {text-shadow:0 1px 2px #000,0 0 5px #000;}\n    .ring-svg {filter:drop-shadow(0 1px 2px rgba(0,0,0,.8));}\n","width":720,"height":620,"responsive":true},options);
  const dust=createImageDustDisintegration(surface,options);
  return {
    ...surface.controller,
    update(next){surface.controller.update(next);dust.update(next);},
    destroy(){dust.destroy();surface.controller.destroy();},
  };
}
