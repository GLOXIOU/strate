const MAX = 1568;

export async function toPhoto(source) {
  const blob = source instanceof Blob ? source : new Blob([source]);
  let img;
  try { img = await createImageBitmap(blob); } catch { throw new Error('Image illisible'); }
  const k = Math.min(1, MAX / Math.max(img.width, img.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const out = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  return { id: crypto.randomUUID(), data: new Uint8Array(await out.arrayBuffer()), url: URL.createObjectURL(out), w: c.width, h: c.height };
}

export const isImage = (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name || '');
export const isStl = (f) => /\.stl$/i.test(f.name || '');
