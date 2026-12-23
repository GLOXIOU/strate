import * as THREE from 'three';

const VERT_HEAD = `
varying vec3 vObj;
varying vec3 vCutN;
varying vec3 vUpV;
varying vec3 vTopV;
uniform vec4 uPlane;
uniform vec3 uUp;
`;
const VERT_BODY = `
vObj = position;
vCutN = normalMatrix * uPlane.xyz;
vUpV = normalMatrix * uUp;
vec3 topDir = abs(uUp.z) > .9 ? vec3(.7071, .7071, 0.) : normalize(cross(uUp, vec3(0., 0., 1.)) + cross(uUp, cross(uUp, vec3(0., 0., 1.))));
vTopV = normalMatrix * topDir;
`;
const FRAG_HEAD = `
varying vec3 vObj;
varying vec3 vCutN;
varying vec3 vUpV;
varying vec3 vTopV;
uniform vec4 uPlane;
uniform float uSide;
uniform vec3 uUp;
uniform vec3 uCap;
uniform float uLayer;
uniform float uBase;
uniform float uGroove;
uniform float uHatch;
uniform float uTint;
uniform vec3 uTintColor;
float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
`;
const FRAG_CLIP = `
if (uSide != 0. && (dot(vObj, uPlane.xyz) - uPlane.w) * uSide > 0.) discard;
`;
const FRAG_NORMAL = `
float capped = 0.;
if (!gl_FrontFacing && uSide != 0.) {
  normal = normalize(vCutN * uSide);
  capped = 1.;
  float h = (vObj.x + vObj.y + vObj.z) / uHatch;
  float hw = fwidth(h);
  float line = 1. - smoothstep(.06, .06 + hw * 1.4, abs(fract(h) - .5));
  diffuseColor.rgb = mix(uCap, uCap * .72, line * (1. - smoothstep(.25, .7, hw)) * .8);
  roughnessFactor = .8;
}
if (uGroove > 0. && capped < .5) {
  vec3 upV = normalize(vUpV);
  float up = dot(normal, upV);
  float ph = (dot(vObj, uUp) - uBase) / uLayer;
  float fw = fwidth(ph);
  float see = uGroove * (1. - smoothstep(.22, .6, fw));
  float side = 1. - smoothstep(.55, .97, abs(up));
  float f = fract(ph) * 2. - 1.;
  float bead = f * abs(f);
  normal = normalize(normal + upV * bead * .55 * see * side);
  float row = hash1(floor(ph));
  diffuseColor.rgb *= 1. + (row - .5) * .05 * see * side;
  float tp = dot(vTopV, normalize(vTopV)) > 0. ? dot(vObj, abs(uUp.z) > .9 ? vec3(.7071, .7071, 0.) : normalize(cross(uUp, vec3(0., 0., 1.)) + cross(uUp, cross(uUp, vec3(0., 0., 1.))))) / .42 : 0.;
  float tw = fwidth(tp);
  float tsee = uGroove * (1. - smoothstep(.22, .6, tw)) * smoothstep(.97, .995, up);
  float tf = fract(tp) * 2. - 1.;
  normal = normalize(normal + normalize(vTopV) * tf * abs(tf) * .3 * tsee);
  roughnessFactor = clamp(roughnessFactor + uGroove * .06, 0., 1.);
}
diffuseColor.rgb = mix(diffuseColor.rgb, uTintColor, uTint);
`;

export function uniforms(color) {
  return {
    uPlane: { value: new THREE.Vector4(0, 0, 1, 0) }, uSide: { value: 0 }, uUp: { value: new THREE.Vector3(0, 0, 1) }, uCap: { value: capOf(color) }, uLayer: { value: 0.2 }, uBase: { value: 0 },
    uGroove: { value: 0 }, uHatch: { value: 3 }, uTint: { value: 0 }, uTintColor: { value: new THREE.Color('#ffffff') },
  };
}

function capOf(color) {
  const c = new THREE.Color(color);
  const hsl = c.getHSL({});
  return c.setHSL(hsl.h, hsl.s * 0.86, Math.min(0.9, hsl.l * 0.92 + 0.1));
}

function patch(m, u) {
  m.userData.u = u;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${FRAG_CLIP}`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${FRAG_NORMAL}`);
  };
  m.customProgramCacheKey = () => 'strate-matter';
  return m;
}

export function plastic(color = '#d9dcdb') {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.46, metalness: 0, ior: 1.46, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  m.shadowSide = THREE.DoubleSide;
  return patch(m, uniforms(color));
}

export function recolor(m, color) {
  m.color.set(color);
  m.userData.u.uCap.value.copy(capOf(color));
}

export function ghost() {
  const m = new THREE.MeshPhysicalMaterial({ color: '#8d9896', roughness: 0.4, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
  return patch(m, uniforms('#8d9896'));
}

export function depthTwin(m) {
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking, side: THREE.DoubleSide });
  d.onBeforeCompile = (s) => {
    s.uniforms.uPlane = m.userData.u.uPlane;
    s.uniforms.uSide = m.userData.u.uSide;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj; uniform vec4 uPlane; uniform float uSide;').replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${FRAG_CLIP}`);
  };
  d.customProgramCacheKey = () => 'strate-depth';
  return d;
}

const cache = new Map();
const once = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };
export const steel = () => once('steel', () => new THREE.MeshPhysicalMaterial({ color: '#b8bcbe', metalness: 1, roughness: 0.34 }));
export const blackSteel = () => once('black', () => new THREE.MeshPhysicalMaterial({ color: '#3a3c3e', metalness: 0.9, roughness: 0.42 }));
export const brass = () => once('brass', () => new THREE.MeshPhysicalMaterial({ color: '#c8a355', metalness: 1, roughness: 0.32 }));
export const chrome = () => once('chrome', () => new THREE.MeshPhysicalMaterial({ color: '#dfe2e4', metalness: 1, roughness: 0.12 }));
export const paint = (color, roughness = 0.6, metalness = 0) => once(`p${color}${roughness}${metalness}`, () => new THREE.MeshPhysicalMaterial({ color, roughness, metalness }));

export const edgeLine = () => once('edge', () => new THREE.LineBasicMaterial({ color: '#0f1312', transparent: true, opacity: 0.32, depthWrite: false }));
export const ghostLine = () => once('ghostline', () => new THREE.LineBasicMaterial({ color: '#4c5755', transparent: true, opacity: 0.4, depthWrite: false }));
