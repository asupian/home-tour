// Sun, sky, ambient and approximate bounce light. Sun position is real for the site's latitude, longitude and bearing.
import * as THREE from 'three';
import { sunDirection, sunPosition } from './sun.js';
import { TIERS } from './quality.js';
import { mat } from './materials.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createLighting(scene, renderer, model, site, tier = 'full') {
  let T = TIERS[tier];
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  // Sky dome with controlled brightness (also the source of the reflection / ambient environment).
  const skyU = { sunDir: { value: new THREE.Vector3(0, 1, 0) }, zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() }, sunCol: { value: new THREE.Color() }, glow: { value: 1 } };
  const skyMat = new THREE.ShaderMaterial({ uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }',
    fragmentShader: `uniform vec3 sunDir, zenith, horizon, ground, sunCol; uniform float glow; varying vec3 vDir;
      float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + vec2(1, 1)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, v = 0.0; for (int i = 0; i < 5; i++) { v += a * vn(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
      void main(){ vec3 d = normalize(vDir); float h = d.y;
        vec3 c = mix(horizon, zenith, pow(max(h, 0.0), 0.42));
        c = mix(c, ground, smoothstep(0.0, -0.06, h));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        vec2 cu = d.xz / (abs(h) + 0.22) * 0.55 + vec2(0.31, 0.12);
        float cl = fbm(cu) * 0.62 + fbm(cu * 2.7 + 5.2) * 0.38;
        float cover = smoothstep(0.50, 0.80, cl) * smoothstep(0.015, 0.2, h);
        vec3 cloudCol = mix(horizon, vec3(max(max(horizon.r, horizon.g), horizon.b)), 0.6) * 1.12 + sunCol * (0.05 + 0.25 * pow(s, 8.0));
        c = mix(c, cloudCol * mix(0.82, 1.0, smoothstep(0.5, 0.9, cl)), cover * 0.82);
        c += sunCol * (pow(s, 900.0) * 14.0 + pow(s, 60.0) * 0.5 + pow(s, 6.0) * 0.22) * glow * smoothstep(-0.08, 0.02, h);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), skyMat); sky.name = 'sky'; sky.userData.kind = 'sky'; sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);
  const envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
  const pmrem = new THREE.PMREMGenerator(renderer); let envRT = null, envTimer = 0;

  const sun = new THREE.DirectionalLight(0xffffff, 3); sun.name = 'sun'; sun.castShadow = true;
  const sc = sun.shadow.camera; sc.left = -24; sc.right = 24; sc.top = 24; sc.bottom = -24; sc.near = 1; sc.far = 140;
  sun.shadow.mapSize.set(T.shadowMap, T.shadowMap); sun.shadow.bias = -0.00025; sun.shadow.normalBias = 0.035; sun.shadow.radius = 2.5;
  sun.target.position.set(0, -2, 0); scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xdde8f6, 0x93877a, 1); scene.add(hemi);
  const fills = []; for (let i = 0; i < T.fillLights; i++) { const p = new THREE.PointLight(0xffe3bf, 0, 7.5, 1.6); p.userData.kind = 'fill'; scene.add(p); fills.push(p); }

  // Window "portals": each large window or glass door is a soft rectangular source of sky light shining into the room,
  // so interiors are lit from their windows (bright near the glass, falling off across the room) instead of evenly.
  const portals = []; if (T.portals) { RectAreaLightUniformsLib.init(); for (let i = 0; i < T.portals; i++) { const p = new THREE.RectAreaLight(0xffffff, 0, 1, 1); p.userData.kind = 'portal'; p.visible = false; scene.add(p); portals.push(p); } }
  function updatePortals() {
    for (const p of portals) p.visible = false;
    if (!portals.length || state.open) return; const day = smooth(-4, 10, state.alt); if (day <= 0.01) return;
    const cand = [];
    for (const lv of Object.values(model.levels)) {
      if (state.focus && state.focus !== lv.name) continue;
      for (const o of lv.openings) {
        if (!o.exterior || !o.out || o.type === 'garage' || o.type === 'entry' || o.type === 'slab') continue;
        const z0 = o.kind === 'window' ? o.sill : 0.05, z1 = (o.kind === 'window' ? o.head : (o.h ?? 2.03)) + (o.upper ? o.upper.head - o.head : 0), hgt = z1 - z0; if (!(hgt >= 0.3) || !(o.len >= 0.35)) continue;
        cand.push({ o, lv, z0, hgt, area: o.len * hgt });
      }
    }
    cand.sort((a, b) => b.area - a.area);
    cand.slice(0, portals.length).forEach((c, i) => {
      const p = portals[i], { o, lv } = c, sunny = Math.max(0, o.out[0] * state.dir.x + o.out[1] * -state.dir.z);
      p.width = o.len * 0.94; p.height = c.hgt * 0.94; p.position.set(o.center[0] - o.out[0] * 0.09, lv.floorY + c.z0 + c.hgt / 2, -(o.center[1] - o.out[1] * 0.09));
      p.lookAt(p.position.x - o.out[0], p.position.y - 0.15, p.position.z + o.out[1]);
      p.color.copy(skyU.horizon.value).lerp(skyU.zenith.value, 0.25).lerp(sun.color, 0.3 * sunny).lerp(C(0xfff6ea), 0.68); p.intensity = state.portalGain * (8.5 + 4 * sunny) * day; p.visible = true;
    });
  }

  // Interior light probe: a small cube-map photo taken from inside the room becomes the ambient light and the reflections for
  // everything indoors, so walls pick up the colour of the floor and ceiling, and glossy surfaces mirror the windows, not open sky.
  const probeRT = T.probe ? new THREE.WebGLCubeRenderTarget(T.probe, { type: THREE.HalfFloatType, generateMipmaps: false }) : null, probeCam = probeRT ? new THREE.CubeCamera(0.06, 90, probeRT) : null;
  let probeEnv = null, probePos = null, probeAt = null, probeTimer = 0, probeTex = null;
  function applyProbe(tex) {
    if (probeTex === tex) return; const flip = !probeTex !== !tex; probeTex = tex;
    scene.traverse(o => { if (!o.isMesh) return; const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) { if (!m || !m.isMeshStandardMaterial || m.userData.outdoor) continue; if (m.userData.env0 === undefined) m.userData.env0 = m.envMapIntensity; m.envMap = tex; m.envMapIntensity = tex ? (m.transparent ? 0.22 : Math.min(1.25, m.userData.env0) * state.probeGain * (state.bounceK ?? 1)) : m.userData.env0; if (flip) m.needsUpdate = true; } });
  }
  function defaultProbePos() { const lv = model.levels[state.focus] || Object.values(model.levels)[0], r = [...lv.rooms.values()].filter(r => !r.solid && !r.outdoor).sort((a, b) => b.area - a.area)[0]; return r ? new THREE.Vector3(r.center[0], lv.floorY + 1.35, -r.center[1]) : new THREE.Vector3(0, 1.35, 0); }
  function captureProbe(passes = 1, fresh = false) {
    probeTimer = 0; if (!probeCam) return; if (state.open) { applyProbe(null); return; }
    if (fresh) applyProbe(null);   // start the bounce from nothing: the old capture must not light the new one (lamps switched off stayed lit)
    const p = probePos || defaultProbePos(); probeAt = p.clone(); probeCam.position.copy(p);
    const hidden = []; scene.traverse(o => { if (o.visible && (o.userData.noPick || o.isLine || o.isLineSegments || o.isSprite) && !o.isLight) { hidden.push(o); o.visible = false; } });
    for (let i = 0; i < passes; i++) { probeCam.update(renderer, scene); const rt = pmrem.fromCubemap(probeRT.texture); applyProbe(rt.texture); if (probeEnv) probeEnv.dispose(); probeEnv = rt; }
    for (const o of hidden) o.visible = true; api.onChange && api.onChange();
  }
  const queueProbe = (ms = 160, passes = 1, fresh = false) => { if (!probeCam) return; clearTimeout(probeTimer); probeTimer = setTimeout(() => captureProbe(passes, fresh), ms); };

  const state = { probeGain: 0.6, portalGain: 1, date: new Date(), dir: new THREE.Vector3(0, 1, 0), alt: 45, az: 180, lightsOn: null, focus: null, night: false, dark: false };   // lightsOn: null = automatic (on after dusk), else the user's choice

  function refreshEnv(now) {
    const run = () => { envTimer = 0; const rt = pmrem.fromScene(envScene, 0, 1, 200); scene.environment = rt.texture; if (envRT) envRT.dispose(); envRT = rt; api.onChange && api.onChange(); };
    clearTimeout(envTimer); if (now) run(); else envTimer = setTimeout(run, 180);
  }

  function updateFills() {
    for (const f of fills) f.intensity = 0;
    if (state.open) return;                                  // ceilings off: the sun floods in, no bounce to fake
    const d = state.dir, day = smooth(1, 14, state.alt);
    if (day <= 0.01) return;
    const cand = [];
    for (const lv of Object.values(model.levels)) {
      if (state.focus && state.focus !== lv.name) continue;
      for (const o of lv.openings) {
        if (!o.exterior || o.type === 'garage' || o.type === 'entry' || o.type === 'slab') continue;
        if (!o.out) continue;
        const dot = o.out[0] * d.x + o.out[1] * -d.z;
        if (dot < 0.06) continue;
        const z0 = o.kind === 'window' ? o.sill : 0, z1 = o.kind === 'window' ? o.head : o.h, zc = (z0 + z1) / 2 + (o.upper ? 0.5 : 0);
        const area = o.len * (z1 - z0 + (o.upper ? o.upper.head - o.upper.sill : 0));
        let t = zc / Math.max(0.08, d.y); const [cx, cy] = o.center;
        const reach = Math.hypot(d.x, d.z) * t; if (reach > 3.2) t *= 3.2 / reach;
        const px = cx - d.x * t, py = cy + d.z * t, pz = Math.max(0.3, zc - d.y * t + 0.3);
        const r = lv.roomAt(px, py); if (!r || r.outdoor) continue;
        cand.push({ w: area * dot * day, x: px, y: py, z: pz, lv, floor: r.floor });
      }
    }
    cand.sort((a, b) => b.w - a.w);
    const tint = { maple: 0xffdfb2, oak: 0xffd9a6, carpet: 0xf3e6d2, tile: 0xeeeae4, concrete: 0xdedcd8 };
    cand.slice(0, T.fillLights).forEach((c, i) => { const f = fills[i]; f.color.set(tint[c.floor] || 0xffe3bf); f.intensity = Math.min(9, 2.4 * c.w); f.position.set(c.x, c.lv.floorY + c.z, -c.y); });
  }

  const C = h => new THREE.Color(h);
  let horizonFn = null;   // compass bearing -> skyline elevation (degrees), from the scenery
  function apply() {
    const { alt, dir } = state, day = smooth(-3, 9, alt), gold = smooth(22, 2, alt) * smooth(-6, 1, alt), night = state.night = alt < -1;
    sun.position.copy(sun.target.position).addScaledVector(dir.clone().setY(Math.max(dir.y, 0.03)).normalize(), 70);
    sun.intensity = 3.6 * smooth(-0.5, 12, alt) * (horizonFn && horizonFn(state.az) != null ? smooth(horizonFn(state.az) - 0.4, horizonFn(state.az) + 0.6, alt) : 1); sun.castShadow = sun.visible = sun.intensity > 0.01;   // behind the hill: no direct sun
    sun.color.copy(C(0xffa861)).lerp(C(0xfff4e4), smooth(0, 30, alt));
    const closed = portals.length && !state.open;        // roof on: ambient mostly comes through the windows (portals)
    hemi.intensity = (0.1 + 1.75 * day) * (closed ? (probeCam ? 0.1 : 0.42) : 1); hemi.color.copy(C(0x24304f)).lerp(C(0xe6eefa), day); if (closed) hemi.color.lerp(C(0xfff1df), 0.55 * day); hemi.groundColor.copy(C(0x15151c)).lerp(C(0xb3a797), day);
    skyU.sunDir.value.copy(dir);
    skyU.zenith.value.copy(C(0x04060d)).lerp(C(0x2f6fd0), day);
    skyU.horizon.value.copy(C(0x0b1020)).lerp(C(0xbcd6f2), day).lerp(C(0xf3a268), gold * 0.75);
    skyU.ground.value.copy(C(0x08080a)).lerp(C(0x8d8a80), day);
    skyU.sunCol.value.copy(sun.color); skyU.glow.value = smooth(-4, 3, alt);
    scene.environmentIntensity = 0.25 + 0.3 * day;
    // Lamps: automatic until the user flips the switch; their choice holds until the time crosses sunrise or sunset
    const dark = alt < 2; if (dark !== state.dark) { state.dark = dark; state.lightsOn = null; }
    const on = state.lightsOn ?? dark;
    scene.userData.glow = on;   // the viewport runs its bloom pass only then
    const switched = state.wasOn !== undefined && state.wasOn !== on; state.wasOn = on;
    // Lamp-lit night: the probe's bounce fed on its own lamp-lit capture and the exposure was set for moonlight, so rooms washed out white.
    // Both ease down as it gets dark (at full night: bounce x0.4, exposure x0.58), giving warm pools of light and darker corners.
    const lampK = on ? 1 - day : 0; state.bounceK = 1 - 0.6 * lampK;
    renderer.toneMappingExposure = (day < 0.5 ? 1.15 : 0.95) * (1 - 0.42 * lampK) * (state.open ? 0.62 + 0.38 * (1 - day) : closed ? (probeCam ? 0.9 : 1.12) : 1);
    for (const l of model.fixtureLights || []) { l.intensity = on ? l.userData.power * (day > 0.6 ? 0.5 : 1) : 0; }
    mat('lightOn').emissiveIntensity = on ? 2.4 : 0.15;
    for (const fn of model.lampHooks || []) fn(on, day);
    updateFills(); updatePortals(); refreshEnv(false); if (state.open) applyProbe(null); else if (switched) queueProbe(60, 3, true); else queueProbe(220, probeTex ? 1 : 3);
  }

  const api = {
    sun, sky, hemi, state, onChange: null,
    setTime(date) { state.date = date; const p = sunPosition(date, site.lat, site.lon); state.alt = p.altitude; state.az = p.azimuth; const v = sunDirection(date, site); state.dir.set(v[0], v[1], v[2]); apply(); return p; },
    setLightsOn(v) { state.lightsOn = v == null ? null : !!v; apply(); },
    /** Whether the lamps are on now (the user's choice, or automatic: on after dusk). */
    lampsOn: () => state.lightsOn ?? state.dark,
    setOpen(v) { if (state.open === !!v) return; state.open = !!v; apply(); },
    setFocusLevel(name) { if (state.focus === name) return; state.focus = name; updateFills(); updatePortals(); if (!state.open) queueProbe(60, 2); },
    /** Where the viewer stands (walk mode); null = middle of the level's main room. */
    setProbePos(v) { if (!probeCam) return; if (!v) { if (probePos) { probePos = null; queueProbe(60, 2); } return; } if (probePos && probeAt && probeAt.distanceTo(v) < 1.1) { probePos.copy(v); return; } probePos = (probePos || new THREE.Vector3()).copy(v); if (!state.open) queueProbe(140, 1); },
    refreshProbe: (passes = 2) => queueProbe(80, passes),
    setHorizon(fn) { horizonFn = fn || null; apply(); },
    setQuality(t) { T = TIERS[t]; sun.shadow.mapSize.set(T.shadowMap, T.shadowMap); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } apply(); },
    refresh: apply,
  };
  refreshEnv(true);
  return api;
}
