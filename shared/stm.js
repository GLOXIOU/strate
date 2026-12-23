const MAGIC = 0x314d5453;

export function readStm(buffer) {
  const ab = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const view = new DataView(ab);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('Maillage illisible');
  const n = view.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, n)));
  let o = 8 + n;
  const take = (T, len) => { const a = new T(ab, o, len); o += len * 4; return a; };
  const position = take(Float32Array, head.v * 3);
  const normal = take(Float32Array, head.v * 3);
  const index = take(Uint32Array, head.i);
  const lines = take(Float32Array, head.l * 3);
  const counts = take(Uint32Array, head.c);
  if (head.scale !== 1) {
    for (let i = 0; i < position.length; i++) position[i] *= head.scale;
    for (let i = 0; i < lines.length; i++) lines[i] *= head.scale;
  }
  return { position, normal, index, lines, counts };
}

export function writeStm({ position, normal, index, lines = new Float32Array(0), counts = new Uint32Array(0) }) {
  let head = JSON.stringify({ v: position.length / 3, i: index.length, l: lines.length / 3, c: counts.length, scale: 1 });
  while (new TextEncoder().encode(head).length % 4) head += ' ';
  const h = new TextEncoder().encode(head);
  const out = new Uint8Array(8 + h.length + 4 * (position.length + normal.length + index.length + lines.length + counts.length));
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, h.length, true);
  out.set(h, 8);
  let o = 8 + h.length;
  for (const a of [position, normal, index, lines, counts]) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o);
    o += a.byteLength;
  }
  return out;
}
