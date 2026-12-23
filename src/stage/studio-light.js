import * as THREE from 'three';

function panel(scene, { w, h, at, look = [0, 0, 0], power, color = 0xffffff }) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
  m.position.set(...at);
  m.up.set(0, 0, 1);
  m.lookAt(...look);
  scene.add(m);
}

export function studioLight(renderer) {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(20, 48, 32);
  const shell = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'varying vec3 vP; void main(){ float z = normalize(vP).z; vec3 low = vec3(.30,.31,.315); vec3 mid = vec3(.62,.64,.65); vec3 top = vec3(.86,.88,.90); vec3 c = z < 0. ? mix(mid, low, smoothstep(0.,.7,-z)) : mix(mid, top, smoothstep(0.,.9,z)); gl_FragColor = vec4(c,1.); }',
  });
  scene.add(new THREE.Mesh(geo, shell));
  panel(scene, { w: 9, h: 7, at: [-3, -5, 11], power: 5.2 });
  panel(scene, { w: 2.6, h: 9, at: [-12, -3, 4], power: 3.8, color: 0xfffaf2 });
  panel(scene, { w: 2, h: 8, at: [11, 5, 5], power: 4.6, color: 0xf3f8ff });
  panel(scene, { w: 9, h: 2, at: [2, 12, 7], power: 2.6 });
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(scene, 0.03, 0.1, 100);
  pm.dispose();
  scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  return rt.texture;
}
