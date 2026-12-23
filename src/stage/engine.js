import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { Clock, damp, lerp } from './ease.js';
import { Rig } from './rig.js';
import { studioLight } from './studio-light.js';

const TONES = {
  day: { inner: '#f3f4f3', outer: '#d5d9d8', env: 0.74, key: 1.95, keyColor: '#fffaf3', shadow: 0.3, contact: 0.52, grid: 0.13, gridColor: '#3d4a48' },
  night: { inner: '#4b5153', outer: '#1b1e20', env: 0.6, key: 2, keyColor: '#fff4e4', shadow: 0.55, contact: 0.72, grid: 0.1, gridColor: '#dfe6e4' },
};
const SAMPLES = 40;

const halton = (i, b) => { let f = 1, r = 0; for (let n = i; n > 0; n = Math.floor(n / b)) { f /= b; r += f * (n % b); } return r; };

const FINAL = {
  uniforms: { tNow: { value: null }, tPrev: { value: null }, uFade: { value: 0 }, uExposure: { value: 1 }, uAlpha: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tNow, tPrev; uniform float uExposure, uFade, uAlpha;
    vec3 neutral(vec3 c) {
      const float s = .8 - .04; const float d = .15;
      float x = min(c.r, min(c.g, c.b)); float o = x < .08 ? x - 6.25 * x * x : .04; c -= o;
      float p = max(c.r, max(c.g, c.b)); if (p < s) return c;
      float q = 1. - s; float n = 1. - q * q / (p + q - s); c *= n / p;
      float g = 1. - 1. / (d * (p - n) + 1.); return mix(c, vec3(n), g);
    }
    vec3 oetf(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
    float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 t = texture2D(tNow, vUv);
      if (uFade > 0.) t = mix(t, texture2D(tPrev, vUv), uFade);
      vec3 c = uAlpha > .5 && t.a > 0. ? t.rgb / t.a : t.rgb;
      c = oetf(clamp(neutral(c * uExposure), 0., 1.)) + (rnd(gl_FragCoord.xy) - .5) / 255.;
      float a = uAlpha > .5 ? t.a : 1.;
      gl_FragColor = vec4(c * a, a);
    }`,
};
const MIX = {
  uniforms: { tNow: { value: null }, tOld: { value: null }, uK: { value: 1 } },
  vertexShader: FINAL.vertexShader,
  fragmentShader: 'varying vec2 vUv; uniform sampler2D tNow, tOld; uniform float uK; void main(){ gl_FragColor = mix(texture2D(tOld, vUv), texture2D(tNow, vUv), uK); }',
};
const BACK = {
  uniforms: { uInner: { value: new THREE.Color() }, uOuter: { value: new THREE.Color() }, uCenter: { value: new THREE.Vector2(0.5, 0.42) }, uRatio: { value: 1.6 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1., 1.); }',
  fragmentShader: 'varying vec2 vUv; uniform vec3 uInner, uOuter; uniform vec2 uCenter; uniform float uRatio; void main(){ vec2 d = (vUv - uCenter) * vec2(uRatio, 1.15); gl_FragColor = vec4(mix(uInner, uOuter, smoothstep(.05, 1.02, length(d))), 1.); }',
};
const GRID = {
  uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0.12 }, uFade: { value: 300 }, uMid: { value: new THREE.Vector2() }, uUnit: { value: 10 } },
  vertexShader: 'varying vec3 vP; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: `
    varying vec3 vP; uniform vec3 uColor; uniform float uAlpha, uFade, uUnit; uniform vec2 uMid;
    float grid(vec2 p, float u) { vec2 q = p / u; vec2 w = fwidth(q); vec2 g = abs(fract(q - .5) - .5); vec2 l = 1. - smoothstep(vec2(0.), w * 1.25, g); vec2 k = 1. - smoothstep(vec2(.18), vec2(.5), w); return max(l.x * k.x, l.y * k.y); }
    void main() {
      float d = distance(vP.xy, uMid) / uFade;
      float f = pow(max(0., 1. - d), 1.7);
      float a = max(grid(vP.xy, uUnit) * .5, grid(vP.xy, uUnit * 5.));
      gl_FragColor = vec4(uColor, a * f * uAlpha);
    }`,
};

export class Engine {
  constructor(canvas, { ratio = null, live = true, alpha = false } = {}) {
    this.canvas = canvas;
    this.live = live;
    this.ratio = ratio;
    this.alpha = alpha;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha, powerPreference: 'high-performance', preserveDrawingBuffer: !live });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene = new THREE.Scene();
    this.scene.environment = studioLight(this.renderer);
    this.camera = new THREE.PerspectiveCamera(27, 1, 1, 10000);
    this.rig = new Rig(this.camera);
    this.clock = new Clock();
    this.updates = new Set();
    this.samples = 0;
    this.quality = SAMPLES;
    this.dirty = true;
    this.tone = 0;
    this.toneGoal = 0;
    this.lastTone = -1;
    this.bounds = new THREE.Box3(new THREE.Vector3(-60, -60, 0), new THREE.Vector3(60, 60, 60));
    this.floorZ = 0;
    this.goal = { box: this.bounds.clone(), floor: 0 };
    this.key = new THREE.DirectionalLight('#fffaf3', 2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 5;
    this.scene.add(this.key, this.key.target);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 6 }));
    this.floor.receiveShadow = true;
    this.floor.renderOrder = -8;
    this.grid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ ...GRID, uniforms: THREE.UniformsUtils.clone(GRID.uniforms), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 6 }));
    this.grid.renderOrder = -9;
    this.gridOn = 1;
    this.scene.add(this.floor, this.grid);
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ ...BACK, uniforms: THREE.UniformsUtils.clone(BACK.uniforms), depthTest: false, depthWrite: false }));
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -100;
    this.backdrop.visible = !alpha;
    this.scene.add(this.backdrop);
    this.contact = new Contact(this.renderer);
    this.scene.add(this.contact.mesh);
    this.final = new FullScreenQuad(new THREE.ShaderMaterial({ ...FINAL, uniforms: THREE.UniformsUtils.clone(FINAL.uniforms), depthTest: false, depthWrite: false, transparent: false, blending: THREE.NoBlending }));
    this.final.material.uniforms.uAlpha.value = alpha ? 1 : 0;
    this.blend = new FullScreenQuad(new THREE.ShaderMaterial({ ...MIX, uniforms: THREE.UniformsUtils.clone(MIX.uniforms), depthTest: false, depthWrite: false, blending: THREE.NoBlending }));
    this.width = this.height = 0;
    this.lightDir = new THREE.Vector3(-0.46, -0.62, 1.12).normalize();
    if (live) {
      this.rig.attach(canvas);
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(canvas.parentElement);
      this.resize();
      this.loop = this.loop.bind(this);
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.loop);
    }
  }

  resize(w, h) {
    const box = w ? { width: w, height: h } : this.canvas.parentElement.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const pr = this.ratio || Math.min(2, window.devicePixelRatio || 1);
    const key = `${box.width}x${box.height}@${pr}`;
    if (key === this.sizeKey) return;
    this.sizeKey = key;
    this.width = box.width;
    this.height = box.height;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(box.width, box.height, !!this.live);
    const pw = Math.round(box.width * pr), ph = Math.round(box.height * pr);
    for (const t of [this.main, this.accA, this.accB, this.old]) t?.dispose();
    this.old = null;
    this.main = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, samples: 4 });
    this.accA = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.accB = this.accA.clone();
    this.rig.size = [box.width, box.height];
    this.rig.settled = false;
    this.backdrop.material.uniforms.uRatio.value = box.width / box.height;
    this.touch();
  }

  touch() { this.dirty = true; }

  setTone(name, now = false) {
    this.toneGoal = name === 'night' ? 1 : 0;
    if (now) this.tone = this.toneGoal;
    this.touch();
  }

  applyTone() {
    if (this.tone === this.lastTone) return;
    this.lastTone = this.tone;
    const a = TONES.day, b = TONES.night, t = this.tone;
    const mix = (k) => new THREE.Color(a[k]).lerp(new THREE.Color(b[k]), t);
    const num = (k) => lerp(a[k], b[k], t);
    const u = this.backdrop.material.uniforms;
    u.uInner.value.copy(mix('inner'));
    u.uOuter.value.copy(mix('outer'));
    this.scene.environmentIntensity = num('env');
    this.key.intensity = num('key');
    this.key.color.copy(mix('keyColor'));
    this.floor.material.opacity = num('shadow');
    this.contact.strength = num('contact');
    this.grid.material.uniforms.uColor.value.copy(mix('gridColor'));
    this.gridAlpha = num('grid');
  }

  setBounds(box, floorZ = 0, now = false) {
    if (box.isEmpty()) return;
    this.goal.box.copy(box);
    this.goal.floor = floorZ;
    if (now || !this.live) {
      this.bounds.copy(box);
      this.floorZ = floorZ;
    }
    this.touch();
  }

  chase(dt) {
    const b = this.bounds, g = this.goal.box;
    const gap = b.min.distanceTo(g.min) + b.max.distanceTo(g.max) + Math.abs(this.floorZ - this.goal.floor);
    if (gap < 0.02) return false;
    const k = 1 - Math.exp(-5.5 * dt);
    b.min.lerp(g.min, k);
    b.max.lerp(g.max, k);
    this.floorZ = lerp(this.floorZ, this.goal.floor, k);
    return true;
  }

  layout() {
    const c = this.bounds.getCenter(new THREE.Vector3());
    const r = Math.max(20, this.bounds.getSize(new THREE.Vector3()).length() / 2);
    this.floor.position.set(c.x, c.y, this.floorZ);
    this.floor.scale.setScalar(r * 14);
    this.grid.position.set(c.x, c.y, this.floorZ - 0.05);
    this.grid.scale.setScalar(r * 12);
    const g = this.grid.material.uniforms;
    g.uFade.value = r * 4.2;
    g.uMid.value.set(c.x, c.y);
    g.uAlpha.value = this.gridAlpha * this.gridOn;
    this.grid.visible = this.gridOn > 0.01;
    this.contact.place(c, r, this.floorZ);
    this.lightCenter = c;
    this.lightRadius = r;
  }

  aim(jx = 0, jy = 0) {
    const r = this.lightRadius, c = this.lightCenter;
    const side = new THREE.Vector3().crossVectors(this.lightDir, new THREE.Vector3(0, 0, 1)).normalize();
    const up = new THREE.Vector3().crossVectors(side, this.lightDir);
    const d = this.lightDir.clone().addScaledVector(side, jx).addScaledVector(up, jy).normalize();
    this.key.position.copy(c).addScaledVector(d, r * 3.4);
    this.key.target.position.copy(c);
    this.key.target.updateMatrixWorld();
    const s = this.key.shadow.camera;
    s.left = s.bottom = -r * 1.45;
    s.right = s.top = r * 1.45;
    s.near = r * 0.6;
    s.far = r * 7;
    s.updateProjectionMatrix();
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = r * 0.0016;
    this.key.shadow.needsUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.step(dt);
  }

  step(dt) {
    if (!this.width) return;
    let busy = this.clock.tick(dt);
    for (const f of this.updates) if (f(dt)) busy = true;
    if (Math.abs(this.tone - this.toneGoal) > 0.001) { this.tone = damp(this.tone, this.toneGoal, 3.2, dt); busy = true; } else if (this.tone !== this.toneGoal) { this.tone = this.toneGoal; busy = true; }
    if (this.chase(dt)) busy = true;
    if (this.rig.update(dt)) busy = true;
    if (busy || this.dirty) { this.samples = 0; this.dirty = false; }
    if (this.samples >= this.quality) return;
    this.sample();
    this.present();
  }

  sample() {
    const r = this.renderer;
    const n = this.samples;
    if (n === 0) {
      this.applyTone();
      this.layout();
      this.contact.render(this.scene, [this.floor, this.grid, this.backdrop, this.contact.mesh]);
    }
    let jx = 0, jy = 0;
    if (n > 0) {
      const a = halton(n, 2) * Math.PI * 2, q = Math.sqrt(halton(n, 3)) * 0.17;
      jx = Math.cos(a) * q;
      jy = Math.sin(a) * q;
    }
    this.aim(jx, jy);
    const c = this.camera;
    const save = [c.projectionMatrix.elements[8], c.projectionMatrix.elements[9]];
    if (n > 0) {
      c.projectionMatrix.elements[8] += ((halton(n, 5) - 0.5) * 2) / this.main.width;
      c.projectionMatrix.elements[9] += ((halton(n, 7) - 0.5) * 2) / this.main.height;
      c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    }
    r.setRenderTarget(this.main);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, c);
    c.projectionMatrix.elements[8] = save[0];
    c.projectionMatrix.elements[9] = save[1];
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.fold(1 / (n + 1), this.main);
    this.samples++;
  }

  fold(k, source) {
    const b = this.blend.material.uniforms;
    b.tNow.value = source.texture;
    b.tOld.value = this.accA.texture;
    b.uK.value = k;
    this.renderer.setRenderTarget(this.accB);
    this.blend.render(this.renderer);
    [this.accA, this.accB] = [this.accB, this.accA];
  }

  async warm(root, still) {
    if (!this.main) return;
    const r = this.renderer;
    r.setRenderTarget(this.main);
    const ready = r.compileAsync(root, this.camera, this.scene);
    r.setRenderTarget(null);
    await ready;
    if (!still()) return;
    this.scene.add(root);
    this.samples = 0;
    this.sample();
    this.scene.remove(root);
    root.traverse((o) => o.geometry?.dispose());
    this.touch();
  }

  present(target = null) {
    const u = this.final.material.uniforms;
    u.tNow.value = this.accA.texture;
    u.tPrev.value = this.old?.texture || null;
    u.uFade.value = this.old ? this.fade : 0;
    this.renderer.setRenderTarget(target);
    this.final.render(this.renderer);
  }

  dissolve(duration = 0.55) {
    if (!this.accA || !this.samples) return;
    this.old?.dispose();
    this.old = this.accA.clone();
    const b = this.blend.material.uniforms;
    b.tNow.value = this.accA.texture;
    b.tOld.value = this.accA.texture;
    b.uK.value = 1;
    this.renderer.setRenderTarget(this.old);
    this.blend.render(this.renderer);
    this.fade = 1;
    this.fading?.stop();
    this.fading = this.clock.run(duration, (t) => { this.fade = 1 - t; if (t >= 1) { this.old?.dispose(); this.old = null; } }, { ease: (t) => t * t * (3 - 2 * t) });
  }

  still(samples = 24) {
    this.samples = 0;
    this.rig.settled = false;
    this.rig.apply();
    for (let i = 0; i < samples; i++) this.sample();
    this.present();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.observer?.disconnect();
    this.rig.detach?.();
    this.renderer.dispose();
  }
}

const DEPTH = {
  uniforms: { uH: { value: 40 } },
  vertexShader: `
    varying float vZ;
    void main() {
      vec4 p = vec4(position, 1.);
      #ifdef USE_INSTANCING
      p = instanceMatrix * p;
      #endif
      vec4 mv = modelViewMatrix * p;
      vZ = -mv.z;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: 'varying float vZ; uniform float uH; void main(){ float a = 1. - clamp((vZ - 1.) / uH, 0., 1.); gl_FragColor = vec4(0., 0., 0., a * a * .9); }',
};
const BLUR = {
  uniforms: { tMap: { value: null }, uDir: { value: new THREE.Vector2() } },
  vertexShader: FINAL.vertexShader,
  fragmentShader: 'varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uDir; void main(){ float s = 0.; float w = 0.; for (int i = -7; i <= 7; i++) { float k = exp(-float(i * i) / 22.); s += texture2D(tMap, vUv + uDir * float(i)).a * k; w += k; } gl_FragColor = vec4(0., 0., 0., s / w); }',
};

class Contact {
  constructor(renderer, size = 512) {
    this.renderer = renderer;
    this.a = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType });
    this.b = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false });
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 100);
    this.depth = new THREE.ShaderMaterial({ ...DEPTH, uniforms: THREE.UniformsUtils.clone(DEPTH.uniforms), side: THREE.DoubleSide, blending: THREE.NoBlending });
    this.blur = new FullScreenQuad(new THREE.ShaderMaterial({ ...BLUR, uniforms: THREE.UniformsUtils.clone(BLUR.uniforms), depthTest: false, depthWrite: false, blending: THREE.NoBlending }));
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.a.texture, color: 0x000000, transparent: true, depthWrite: false, toneMapped: false }));
    this.mesh.renderOrder = -7;
    this.strength = 0.5;
    this.on = 1;
  }

  place(c, r, z) {
    const s = r * 3.1;
    this.mesh.position.set(c.x, c.y, z + 0.02);
    this.mesh.scale.set(-s, s, 1);
    this.camera.left = this.camera.bottom = -s / 2;
    this.camera.right = this.camera.top = s / 2;
    this.height = Math.max(8, r * 0.36);
    this.camera.near = 0;
    this.camera.far = this.height + 1;
    this.camera.position.set(c.x, c.y, z - 1);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(c.x, c.y, z + 100);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.mesh.material.opacity = this.strength * this.on;
    this.radius = 0.0052;
  }

  render(scene, hide) {
    const r = this.renderer;
    const seen = hide.map((o) => o.visible);
    hide.forEach((o) => { o.visible = false; });
    const off = [];
    scene.traverse((o) => { if (o.visible && (o.isLine || o.isLineSegments || o.userData.noShadow)) { off.push(o); o.visible = false; } });
    this.depth.uniforms.uH.value = this.height;
    scene.overrideMaterial = this.depth;
    const auto = r.shadowMap.needsUpdate;
    r.shadowMap.needsUpdate = false;
    r.setRenderTarget(this.a);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, this.camera);
    scene.overrideMaterial = null;
    r.shadowMap.needsUpdate = auto;
    off.forEach((o) => { o.visible = true; });
    hide.forEach((o, i) => { o.visible = seen[i]; });
    const u = this.blur.material.uniforms;
    for (const k of [this.radius, this.radius * 0.45]) {
      u.tMap.value = this.a.texture;
      u.uDir.value.set(k, 0);
      r.setRenderTarget(this.b);
      this.blur.render(r);
      u.tMap.value = this.b.texture;
      u.uDir.value.set(0, k);
      r.setRenderTarget(this.a);
      this.blur.render(r);
    }
  }
}
