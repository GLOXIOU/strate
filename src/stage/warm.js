import * as THREE from 'three';
import { writePath } from '../../shared/toolpath.js';
import { Beads } from './beads.js';
import { strokes } from './builder.js';
import { makeMachine } from './machine.js';
import { depthTwin, edgeLine, ghost, ghostLine, plastic } from './matter.js';

const LINE = { seg: new Float32Array([0, 0, 5, 0]), start: new Float32Array(1), end: new Float32Array([1]), kind: new Uint8Array(1), width: new Uint8Array([40]), layer: new Uint16Array(1), layers: new Float32Array([0.2, 0.2]), meta: {} };

export function swatches() {
  const root = new THREE.Group();
  const cube = new THREE.BoxGeometry(10, 10, 10), edges = new THREE.EdgesGeometry(cube);
  const solid = new THREE.Mesh(cube, plastic());
  solid.customDepthMaterial = depthTwin(solid.material);
  solid.castShadow = solid.receiveShadow = true;
  const beads = new Beads(writePath(LINE).buffer, '#ffffff');
  beads.show(1, 1, true);
  root.add(solid, new THREE.Mesh(cube, ghost()), new THREE.LineSegments(edges, edgeLine()), new THREE.LineSegments(edges, ghostLine()), strokes([[0, 0, 0, 5, 5, 5]]), beads.group);
  for (const kin of ['i3', 'corexy']) root.add(makeMachine({ bed: [120, 120], height: 120, kin, closed: kin === 'corexy' }).root);
  root.traverse((o) => { o.frustumCulled = false; });
  return root;
}
