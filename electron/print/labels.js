import { fail } from '../core/util.js';

const onOff = { 0: 'Non', 1: 'Oui' };
const mm = (tab, group, label, max, min = 0) => ({ tab, group, label, unit: 'mm', kind: 'number', min, max });
const int = (tab, group, label, max, min = 0) => ({ tab, group, label, kind: 'integer', min, max });
const flag = (tab, group, label) => ({ tab, group, label, kind: 'flag', values: onOff });
const pick = (tab, group, label, values) => ({ tab, group, label, kind: 'choice', values });
const speed = (group, label) => ({ tab: 'Vitesse', group, label, unit: 'mm/s', kind: 'number', min: 5, max: 1000 });
const heat = (group, label, max = 350) => ({ tab: 'Filament', group, label, unit: '°C', kind: 'integer', min: 0, max });

const PATTERNS = {
  grid: 'Grille', gyroid: 'Gyroïde', cubic: 'Cubique', adaptivecubic: 'Cubique Adaptatif', honeycomb: 'Nid d\'abeille', '3dhoneycomb': 'Nid d\'abeille 3D',
  triangles: 'Triangles', 'tri-hexagon': 'Tri-hexagone', line: 'Ligne', rectilinear: 'Rectiligne', alignedrectilinear: 'Rectiligne Aligné',
  concentric: 'Concentrique', crosshatch: 'Hachures Croisées', lightning: 'Lightning', supportcubic: 'Support Cubique', hilbertcurve: 'Courbe de Hilbert',
};
const SURFACES = { monotonic: 'Monotone', monotonicline: 'Ligne monotone', concentric: 'Concentrique', rectilinear: 'Rectiligne', hilbertcurve: 'Courbe de Hilbert' };

export const SETTINGS = {
  layer_height: mm('Qualité', 'Hauteur de couche', 'Hauteur de couche', 0.6, 0.04),
  initial_layer_print_height: mm('Qualité', 'Hauteur de couche', 'Hauteur de première couche', 0.6, 0.08),
  seam_position: pick('Qualité', 'Jointure', 'Position de la jointure', { aligned: 'Alignée', nearest: 'La plus proche', back: 'Arrière', random: 'Aléatoire' }),
  xy_hole_compensation: mm('Qualité', 'Précision', 'Compensation de trou X-Y', 2, -2),
  xy_contour_compensation: mm('Qualité', 'Précision', 'Compensation de contour X-Y', 2, -2),
  elefant_foot_compensation: mm('Qualité', 'Précision', 'Compensation de l\'effet patte d\'éléphant', 2),
  ironing_type: pick('Qualité', 'Lissage', 'Type de lissage', { 'no ironing': 'Pas de repassage', top: 'Surfaces Sup.', topmost: 'Surface la plus haute', solid: 'Ttes les couches pleines' }),
  wall_generator: pick('Qualité', 'Générateur de mur', 'Générateur de mur', { classic: 'Classique', arachne: 'Arachné' }),
  only_one_wall_top: flag('Qualité', 'Avancé', 'Un seul mur sur les surfaces supérieures'),
  wall_loops: int('Résistance', 'Parois', 'Nombre de parois', 100),
  detect_thin_wall: flag('Résistance', 'Parois', 'Détecter les parois fines'),
  top_surface_pattern: pick('Résistance', 'Surfaces sup./inf.', 'Motif couche supérieure', SURFACES),
  top_shell_layers: int('Résistance', 'Surfaces sup./inf.', 'Couches supérieures', 100),
  bottom_shell_layers: int('Résistance', 'Surfaces sup./inf.', 'Couches inférieures', 100),
  sparse_infill_density: { tab: 'Résistance', group: 'Remplissage', label: 'Densité de remplissage', unit: '%', kind: 'percent', min: 0, max: 100 },
  sparse_infill_pattern: pick('Résistance', 'Remplissage', 'Motif de remplissage', PATTERNS),
  infill_direction: { tab: 'Résistance', group: 'Remplissage', label: 'Angle de remplissage', unit: '°', kind: 'number', min: 0, max: 360 },
  initial_layer_speed: speed('Vitesse première couche', '1ère couche'),
  outer_wall_speed: speed('Autres couches', 'Mur extérieur'),
  inner_wall_speed: speed('Autres couches', 'Mur intérieur'),
  sparse_infill_speed: speed('Autres couches', 'Remplissage'),
  top_surface_speed: speed('Autres couches', 'Surface supérieure'),
  bridge_speed: speed('Vitesse de surplomb', 'Pont'),
  enable_support: flag('Supports', 'Supports', 'Activer les supports'),
  support_type: pick('Supports', 'Supports', 'Type', { 'tree(auto)': 'Arborescents (auto)', 'normal(auto)': 'Classiques (auto)', 'tree(manual)': 'Arborescents (manuel)', 'normal(manual)': 'Classiques (manuel)' }),
  support_threshold_angle: { tab: 'Supports', group: 'Supports', label: 'Angle de seuil', unit: '°', kind: 'integer', min: 0, max: 90 },
  support_on_build_plate_only: flag('Supports', 'Supports', 'Sur plateau uniquement'),
  support_top_z_distance: mm('Supports', 'Avancé', 'Distance Z supérieure', 2),
  raft_layers: int('Supports', 'Radeau', 'Couches du radeau', 100),
  brim_type: pick('Autre', 'Adhérence au plateau', 'Type de bordure', { auto_brim: 'Auto', no_brim: 'Sans bord', outer_only: 'Bordure extérieure uniquement', inner_only: 'Bordure intérieure uniquement', outer_and_inner: 'Bordure extérieure et intérieure' }),
  brim_width: mm('Autre', 'Adhérence au plateau', 'Largeur de la bordure', 100),
  skirt_loops: int('Autre', 'Adhérence au plateau', 'Boucles de jupe', 10),
  print_sequence: pick('Autre', 'Mode spécial', 'Séquence d\'impression', { 'by layer': 'Par couche', 'by object': 'Par objet' }),
  spiral_mode: flag('Autre', 'Mode spécial', 'Vase spirale'),
  fuzzy_skin: pick('Autre', 'Mode spécial', 'Surface Irrégulière', { none: 'Aucun', external: 'Contour', all: 'Contour et trou', allwalls: 'Toutes les parois' }),
  curr_bed_type: pick('Plateau', 'Plateau', 'Type de plaque', { 'Textured PEI Plate': 'Textured PEI Plate', 'Cool Plate': 'Cool Plate / PLA Plate', 'Engineering Plate': 'Engineering Plate', 'High Temp Plate': 'Smooth PEI Plate / High Temp Plate', 'Supertack Plate': 'Cool Plate SuperTack' }),
  nozzle_temperature_initial_layer: heat('Température de la buse', '1ère couche'),
  nozzle_temperature: heat('Température de la buse', 'Autres couches'),
  bed_temperature: heat('Température du plateau', 'Température du plateau', 130),
};

const PRUSA = {
  layer_height: ['Couches et périmètres', 'Hauteur de couche'], initial_layer_print_height: ['Couches et périmètres', 'Hauteur de la première couche'],
  wall_loops: ['Couches et périmètres', 'Périmètres'], top_shell_layers: ['Couches et périmètres', 'Couches solides : Dessus'], bottom_shell_layers: ['Couches et périmètres', 'Couches solides : Dessous'],
  seam_position: ['Couches et périmètres', 'Position de la jointure'], fuzzy_skin: ['Couches et périmètres', 'Surface Irrégulière'], spiral_mode: ['Couches et périmètres', 'Vase spirale'],
  detect_thin_wall: ['Couches et périmètres', 'Détecter les parois fines'],
  sparse_infill_density: ['Remplissage', 'Densité de remplissage'], sparse_infill_pattern: ['Remplissage', 'Motif de remplissage'], infill_direction: ['Remplissage', 'Angle de remplissage'], ironing_type: ['Remplissage', 'Type de lissage'],
  brim_type: ['Jupe et bordure', 'Type de bordure'], brim_width: ['Jupe et bordure', 'Largeur de la bordure'], skirt_loops: ['Jupe et bordure', 'Boucles (minimum)'],
  enable_support: ['Supports', 'Générer des supports'], support_type: ['Supports', 'Style'], support_threshold_angle: ['Supports', 'Seuil de surplomb'], support_on_build_plate_only: ['Supports', 'Supports sur le plateau uniquement'], raft_layers: ['Supports', 'Couches du radeau'],
};

export function labelOf(key, family = 'bambu') {
  const s = SETTINGS[key];
  const p = family === 'prusa' ? PRUSA[key] : null;
  return p ? { tab: p[0], group: null, label: p[1] } : { tab: s.tab, group: s.group === s.label ? null : s.group, label: s.label };
}

export function normalize(key, value) {
  const s = SETTINGS[key];
  if (!s) throw new Error(`Unknown setting "${key}". Allowed: ${Object.keys(SETTINGS).join(', ')}`);
  if (s.kind === 'flag') return value === true || value === 1 || /^(1|true|yes|oui)$/i.test(String(value)) ? '1' : '0';
  if (s.kind === 'choice') {
    const v = String(value);
    if (!(v in s.values)) throw new Error(`"${key}" must be one of: ${Object.keys(s.values).join(', ')}`);
    return v;
  }
  const n = Number(String(value).replace('%', '').replace(',', '.'));
  if (!Number.isFinite(n) || n < s.min || n > s.max) throw fail(`"${key}" must be a number between ${s.min} and ${s.max}`, `${s.label} : entre ${s.min.toLocaleString('fr-FR')} et ${s.max.toLocaleString('fr-FR')}`);
  const v = s.kind === 'integer' ? Math.round(n) : Math.round(n * 1000) / 1000;
  return s.kind === 'percent' ? `${v}%` : String(v);
}

const first = (v) => (Array.isArray(v) ? v[0] : v);

export function same(key, a, b) {
  const s = SETTINGS[key];
  const x = first(a), y = first(b);
  if (x === undefined || x === null || y === undefined || y === null) return false;
  if (s.kind === 'choice') return String(x) === String(y);
  return Math.abs(parseFloat(x) - parseFloat(y)) < 1e-6;
}

export function display(key, value) {
  const s = SETTINGS[key];
  const v = first(value);
  if (v === undefined || v === null) return null;
  if (s.values) return s.values[String(v)] ?? String(v);
  const n = String(parseFloat(v)).replace('.', ',');
  return s.unit ? (s.unit === '°' ? `${n}°` : `${n} ${s.unit}`) : n;
}
