// Renderer, camera, controls, post-processing and an on-demand render loop.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// Final grade in display space: gentle filmic contrast, a touch of warmth, soft vignette, fine grain to hide banding.
const GradeShader = { uniforms: { tDiffuse: { value: null }, amount: { value: 1 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float amount; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){ vec4 t = texture2D(tDiffuse, vUv); vec3 c = t.rgb; float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 g = mix(vec3(l), c, 1.06); g = mix(g, g * g * (3.0 - 2.0 * g), 0.34); g *= vec3(1.012, 1.0, 0.982);
      vec2 q = vUv - 0.5; g *= 1.0 - dot(q, q) * 0.36; g += (hash(vUv * 917.0) - 0.5) / 255.0 * 1.5;
      gl_FragColor = vec4(mix(c, g, amount), t.a); }` };
import { TIERS } from './quality.js';
import { gateLights } from './lightgate.js';

export function createViewport(canvas, tier) {
  const T = TIERS[tier];
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, T.pixelRatio));
  renderer.localClippingEnabled = true;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#dfe6ee');
  // lamps that are all off are hidden before every render (probe captures included): an unlit light still costs every pixel (lightgate.js)
  let gated = [], gatedAt = -1e9;
  scene.onBeforeRender = () => { const now = performance.now(); if (now - gatedAt > 1000) { gated = []; scene.traverse(o => { if (o.isPointLight && o.userData.kind) gated.push(o); }); gatedAt = now; } gateLights(gated); };
  const persp = new THREE.PerspectiveCamera(50, 1, 0.08, 4000); persp.position.set(-16, 13, 20);
  const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);
  const controls = new OrbitControls(persp, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.09; controls.screenSpacePanning = true; controls.maxPolarAngle = Math.PI * 0.497; controls.minDistance = 0.6; controls.maxDistance = 140;
  controls.zoomToCursor = true; controls.target.set(0, 0, 0);
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  const vp = { renderer, scene, camera: persp, persp, ortho, controls, tier, ao: T.ao, composer: null, gtao: null, overlays: [], onFrame: [], size: new THREE.Vector2() };
  let dirty = true, frames = 0;
  vp.requestRender = (n = 2) => { dirty = true; frames = Math.max(frames, n); };
  controls.addEventListener('change', () => vp.requestRender());

  function buildComposer() {
    if (vp.composer) { vp.composer.dispose?.(); vp.composer = null; vp.gtao = null; }
    if (!vp.ao) return;
    const s = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(s.x, s.y, { samples: 4, type: THREE.HalfFloatType });
    const c = new EffectComposer(renderer, rt);
    c.addPass(new RenderPass(scene, vp.camera));
    const g = new GTAOPass(scene, vp.camera, s.x, s.y);
    g.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.3, thickness: 1.0, scale: 1.35, samples: 16, screenSpaceRadius: false });
    g.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    g.blendIntensity = 1; c.addPass(g);
    const bloom = new UnrealBloomPass(new THREE.Vector2(s.x / 2, s.y / 2), 0.1, 0.6, 3.0); c.addPass(bloom); vp.bloom = bloom;
    c.addPass(new OutputPass()); c.addPass(new ShaderPass(GradeShader));
    vp.composer = c; vp.gtao = g;
  }
  vp.setAO = on => { vp.ao = !!on; buildComposer(); resize(); vp.requestRender(); };
  vp.setCamera = cam => { vp.camera = cam; controls.object = cam; if (vp.composer) for (const p of vp.composer.passes) if (p.camera) p.camera = cam; controls.update(); vp.requestRender(); };

  function resize() {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    if (!w || !h) return;
    vp.size.set(w, h); renderer.setSize(w, h, false);
    persp.aspect = w / h; persp.updateProjectionMatrix();
    const half = (ortho.top - ortho.bottom) / 2 || 10; ortho.left = -half * w / h; ortho.right = half * w / h; ortho.updateProjectionMatrix();
    if (vp.composer) { vp.composer.setPixelRatio(renderer.getPixelRatio()); vp.composer.setSize(w, h); }
    vp.requestRender();
  }
  vp.resize = resize;
  new ResizeObserver(resize).observe(canvas); window.addEventListener('orientationchange', resize);
  let basePR = renderer.getPixelRatio(), lowRes = false;
  vp.setPixelRatio = r => { basePR = r; lowRes = false; renderer.setPixelRatio(r); resize(); };
  // Shadows are re-rendered only when something that casts or the sun changes (vp.invalidateShadows), not on every camera move.
  renderer.shadowMap.autoUpdate = false; let shadowDirty = true; vp.invalidateShadows = () => { shadowDirty = true; vp.requestRender(); };
  // If this GPU cannot hold ~50 fps at full resolution, frames drawn while the view is moving use fewer pixels; the still image is always full quality.
  // Andry, 2026-12-09: the jump in light (occlusion, bloom) and sharpness each time the view stops read as flicker. vp.steady draws moving frames exactly like still
  // ones, but he found that laggy, so it is off unless localStorage home3d.steady = '1'.
  vp.steady = (() => { try { return localStorage.getItem('home3d.steady') === '1'; } catch { return false; } })();
  let slow = 0, adaptive = false, settleTimer = 0, lastFrame = 0;
  const settle = () => { settleTimer = 0; if (vp.override) return; if (lowRes) { lowRes = false; renderer.setPixelRatio(basePR); resize(); } frames = 0; dirty = true; settled = true; };   // shadows do not depend on the camera: no redraw here
  vp.basePixelRatio = () => basePR;
  let settled = false;

  // Bloom only adds the glow round lit lamps (threshold 3: only the shades, not lamp-lit walls), yet costs about half the frame at 2x pixel ratio: it runs only while
  // lamps are on (lighting sets scene.userData.glow) and only on still frames, so a moving view stays light and the still one is unchanged.
  // Fade, don't pop (Andry, 2026-12-09): occlusion and bloom snapping back when the view stops read as flicker. `k` (0 moving … 1 still) eases
  // both: up over ~0.5 s after the view stops, down over ~0.15 s when it starts moving (those few frames still pay for the passes).
  let fade = 1;
  vp.renderNow = (moving = false, k = moving ? 0 : 1) => {   // screenshots and Photo render call it bare: a still frame
    if (vp.steady) k = 1;
    if (vp.bloom) { vp.bloom.enabled = !!scene.userData.glow && k > 0.01; vp.bloom.strength = 0.1 * k; }
    if (vp.gtao) { vp.gtao.enabled = k > 0.01 && !vp.aoOff; vp.gtao.blendIntensity = k; }   // (aoOff: the sun-hours tool turns it off)   // ambient occlusion too: ~30% of a moving frame (and every draw call twice); the still frame has it
    if (vp.composer && !vp.noPost) vp.composer.render(); else renderer.render(scene, vp.camera);
  };
  let last = performance.now();
  function loop(t) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (t - last) / 1000); last = t;
    for (const f of vp.onFrame) f(dt, t);
    if (controls.enabled) controls.update();
    if (vp.override) { vp.override(dt); return; }
    if (fade < 1 && !dirty && frames <= 0 && !settleTimer) { settled = true; dirty = true; }   // keep drawing still frames until the fade-in is done
    if (dirty || frames > 0) {
      dirty = false; frames = Math.max(0, frames - 1);
      if (!settled) {
        const gap = t - lastFrame; if (vp.gov) { adaptive = vp.gov.scale < 0.98; vp.gov.sample(gap); }   // the view-only page tunes the moving resolution itself (viewer.js)
        else if (gap < 120) { slow = gap > 21 ? slow + 1 : Math.max(0, slow - 0.5); if (slow > 3 && !adaptive && basePR > 1.3 && !vp.steady) adaptive = true; }   // 4 slow frames are enough: moving at 1.2x instead of 2x is ~2.5x lighter
        if (adaptive && !lowRes && gap < 120) { lowRes = true; renderer.setPixelRatio(Math.max(1, basePR * (vp.gov ? vp.gov.scale : 0.6))); resize(); dirty = false; }
        clearTimeout(settleTimer); settleTimer = setTimeout(settle, lowRes ? 140 : 320);
      }
      const moving = !settled; settled = false; lastFrame = t;
      if (shadowDirty) { shadowDirty = false; renderer.shadowMap.needsUpdate = true; }
      fade = moving ? Math.max(0, fade - dt / 0.15) : Math.min(1, fade + dt / 0.5);
      vp.renderNow(moving, fade * fade * (3 - 2 * fade)); for (const o of vp.overlays) o();
    }
  }
  buildComposer(); resize(); requestAnimationFrame(loop);
  return vp;
}
