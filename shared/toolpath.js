const MAGIC = 0x31504453;
export const KINDS = ['outer', 'inner', 'infill', 'solid', 'top', 'bottom', 'bridge', 'support', 'brim', 'gap'];

export function writePath({ seg, start, end, kind, width, layer, layers, meta }) {
  const n = kind.length;
  let head = JSON.stringify({ n, layers: layers.length / 2, ...meta });
  while (new TextEncoder().encode(head).length % 4) head += ' ';
  const h = new TextEncoder().encode(head);
  const pad = (4 - (n * 4) % 4) % 4;
  const out = new Uint8Array(8 + h.length + layers.length * 4 + n * 24 + n * 4 + pad);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, h.length, true);
  out.set(h, 8);
  let o = 8 + h.length;
  for (const a of [layers, seg, start, end, layer, kind, width]) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o);
    o += a.byteLength;
  }
  return out;
}

export function readPath(buffer) {
  const ab = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const view = new DataView(ab);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('Trajets illisibles');
  const hl = view.getUint32(4, true);
  const { n, layers: ln, ...meta } = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, hl)));
  let o = 8 + hl;
  const take = (T, len) => { const a = new T(ab, o, len); o += a.byteLength; return a; };
  return { meta, layers: take(Float32Array, ln * 2), seg: take(Float32Array, n * 4), start: take(Float32Array, n), end: take(Float32Array, n), layer: take(Uint16Array, n), kind: take(Uint8Array, n), width: take(Uint8Array, n), count: n };
}
