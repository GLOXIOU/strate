export function clock(seconds) {
  const m = Math.round((seconds || 0) / 60);
  if (m < 1) return '< 1 min';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h >= 24) return `${Math.floor(h / 24)} j ${h % 24} h`;
  return `${h} h ${String(m % 60).padStart(2, '0')}`;
}

export const about = (slicer) => (slicer === 'estimation' ? '≈ ' : '');
export const grams = (g) => (g >= 1000 ? `${(g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} kg` : `${Math.round(g || 0)} g`);
export const mm = (v) => Number(v).toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 });
export const size = (s) => s.map(mm).join(' × ');

export function when(t) {
  const d = new Date(t), now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (days <= 0) return "aujourd'hui";
  if (days === 1) return 'hier';
  if (days < 7) return d.toLocaleDateString('fr-FR', { weekday: 'long' });
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

function light(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}

export const readable = (hex) => (light(hex) > 0.36 ? '#171a19' : '#ffffff');

export function visible(hex, night) {
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const to = night ? 255 : 0;
  const hexed = () => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  for (let i = 0; i < 24 && (night ? light(hexed()) < 0.13 : light(hexed()) > 0.52); i++) { r += (to - r) * 0.07; g += (to - g) * 0.07; b += (to - b) * 0.07; }
  return hexed();
}

export const STATUS = {
  idee: { name: 'Idée', dot: '#aab2b0' },
  conception: { name: 'En conception', dot: '#3f78c9' },
  'a-imprimer': { name: 'À imprimer', dot: '#d8981d' },
  impression: { name: 'En impression', dot: '#3b9150' },
  'a-monter': { name: 'À monter', dot: '#1f8a90' },
  termine: { name: 'Terminé', dot: 'var(--ink)' },
};

export const FILAMENTS = [
  ['Blanc jade', '#f4f5f2'], ['Beige', '#e8d9c4'], ['Gris', '#8e9294'], ['Anthracite', '#3b4043'], ['Noir', '#1b1c1d'], ['Rouge', '#c12e1f'], ['Orange', '#f0702c'], ['Jaune tournesol', '#f5b81c'],
  ['Vert sauge', '#3f8e43'], ['Vert clair', '#7bbf4b'], ['Turquoise', '#12a5a8'], ['Cyan', '#1b8fd6'], ['Bleu', '#1f4fc4'], ['Bleu nuit', '#1d2f5e'], ['Rose', '#ee6a86'], ['Brun', '#7a4a34'],
];
export const MATERIALS = ['PLA', 'PETG', 'TPU', 'ABS', 'ASA'];
export const colorName = (hex) => FILAMENTS.find(([, c]) => c.toLowerCase() === String(hex).toLowerCase())?.[0] || null;
