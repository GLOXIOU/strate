import fs from 'node:fs';
import path from 'node:path';

const [out, ...roots] = process.argv.slice(2);
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const BRANDS = { BBL: 'Bambu Lab', Anker: 'AnkerMake', Qidi: 'QIDI', Ratrig: 'RatRig', Flashforge: 'Flashforge', 'Wanhao France': 'Wanhao' };
const SKIP = /COPY MODE|MIRROR MODE|MMU3|INDX|TurboM|PoopTool|QS\+B|QSKit|BKit|All-Metal|Hardened|- RRF|HF$|Belt Printer|ToolChanger|Repetier|RRF Printer|Food|IS$|\+APS/;
const SKIP_VENDORS = new Set(['OrcaArena', 'Custom', 'Namma', 'Volumic', 'MagicMaker', 'Goofoo', 'Mellow']);
const ENCLOSED = /Bambu Lab (X1|X2D|P1S|P2S|P3C|H2|H3C)|Creality K[12]|QIDI (Q1|Q2$|X-)|Adventurer [345]|Flashforge (Creator|Guider)|CORE One|Centauri|Kobra S1|M1 Pro|SV08 MAX|Sovol Zero|Voron (0|2|Trident)|Troodon|UltiMaker S|xCeler|Raise3D|Thinker X400|FlyingBear S1/i;
const OPEN = /Centauri$|Adventurer 5M$/i;
const CANTILEVER = /A1 mini|MINI|Ender-2 Pro|KP3S|Lucy|Hornet$/i;
const DELTA = /FLSun|DeltaMaker|SeeMeCNC|Predator|Delta/i;
const COREXY = /Bambu Lab (X1|X2D|P1|P2|P3|H2|H3)|Creality (K[12]|Ender-[567])|QIDI (Q|X-)|Voron (0|2|Trident)|Troodon|RatRig V-Core|CORE One|Prusa XL|Centauri|Kobra S1|Adventurer 5M|AD5X|SV0?[58]$|SV08|Sovol Zero|Artillery M1 Pro|Vzbot|SK1$|SP-5|Ghost|Reborn|FlyingBear S1|Snapmaker U1|X5SA|SecKit|Hurakan$|Creator 5|Flashforge (Artemis|Guider)|KLP1|InfiMech|Thinker X400|Rook|Folgertech FT|Dremel|UltiMaker|Raise3D|Gigabot|Terabot|Phrozen Arco/i;
const seen = new Map();

for (const root of roots) {
  for (const f of fs.readdirSync(root).filter((n) => n.endsWith('.json'))) {
    const vendor = f.slice(0, -5);
    const index = read(path.join(root, f));
    if (!index?.machine_model_list || SKIP_VENDORS.has(vendor)) continue;
    const dir = path.join(root, vendor);
    const files = new Map((index.machine_list || []).map((m) => [m.name, m.sub_path]));
    const cache = new Map();
    const flat = (name) => {
      if (cache.has(name)) return cache.get(name);
      const sub = files.get(name);
      const own = (sub && read(path.join(dir, sub))) || {};
      const all = { ...(own.inherits ? flat(own.inherits) : {}), ...own };
      cache.set(name, all);
      return all;
    };
    const variants = [...files.keys()].map(flat).filter((m) => m.printer_model && m.printable_area);
    for (const m of index.machine_model_list) {
      if (SKIP.test(m.name)) continue;
      const mine = variants.filter((v) => v.printer_model === m.name && String(v.instantiation) !== 'false');
      const main = mine.find((v) => String([].concat(v.nozzle_diameter)[0]) === '0.4') || mine[0];
      if (!main) continue;
      const pts = [].concat(main.printable_area).map((p) => p.split('x').map(Number));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const bed = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].map((v) => Math.round(v * 10) / 10);
      const height = Math.round(Number([].concat(main.printable_height)[0]));
      if (!bed[0] || !bed[1] || !height) continue;
      const brand = BRANDS[vendor] || vendor;
      const short = m.name.replace(new RegExp(`^(${brand}|${vendor}|Bambu Lab|Anker|Qidi|RatRig)\\s+`, 'i'), '').trim();
      const full = short.toLowerCase().startsWith(brand.toLowerCase()) ? short : `${brand} ${short}`;
      const s = String([].concat(main.printer_structure)[0] || '');
      const kin = DELTA.test(full) || s === 'delta' ? 'delta' : CANTILEVER.test(short) && bed[0] < 240 ? 'cantilever' : s === 'corexy' || s === 'hbot' || COREXY.test(full) ? 'corexy' : 'i3';
      const nozzles = [...new Set(mine.flatMap((v) => [].concat(v.nozzle_diameter)).map(Number).filter(Boolean))].sort((a, b) => a - b);
      const id = full.normalize('NFKD').toLowerCase().replace(/\+/g, ' plus').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (seen.has(id)) continue;
      const item = { id, brand, name: short, bed, height, kin, nozzles };
      if (vendor !== brand) item.vendor = vendor;
      if (m.name !== full) item.model = m.name;
      if (pts.length > 12 || kin === 'delta') item.round = true;
      if (kin === 'corexy' && ENCLOSED.test(full) && !OPEN.test(short)) item.closed = true;
      seen.set(id, item);
    }
  }
}
const list = [...seen.values()].sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name, 'fr', { numeric: true }));
fs.writeFileSync(out, `[\n${list.map((p) => JSON.stringify(p)).join(',\n')}\n]\n`);
const count = (k) => Object.entries(list.reduce((a, p) => ({ ...a, [p[k]]: (a[p[k]] || 0) + 1 }), {})).map((e) => e.join(':')).join(' ');
console.log(list.length, 'imprimantes ·', count('kin'));
console.log(count('brand'));
