import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const num = (v) => String(Math.round(v * 1e5) / 1e5);
const NS = 'unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

function meshXml({ position: p, index }) {
  const out = ['   <mesh>\n    <vertices>\n'];
  for (let i = 0; i < p.length; i += 3) out.push(`     <vertex x="${num(p[i])}" y="${num(p[i + 1])}" z="${num(p[i + 2])}"/>\n`);
  out.push('    </vertices>\n    <triangles>\n');
  for (let i = 0; i < index.length; i += 3) out.push(`     <triangle v1="${index[i]}" v2="${index[i + 1]}" v3="${index[i + 2]}"/>\n`);
  out.push('    </triangles>\n   </mesh>\n');
  return out.join('');
}

function plateOrigin(i, count, bed) {
  const r = Math.sqrt(count);
  const cols = r > Math.round(r) ? Math.round(r) + 1 : Math.round(r);
  return [(i % cols) * bed[0] * 1.2, -Math.floor(i / cols) * bed[1] * 1.2];
}

export function write3mf({ title, parts, plates, bed, config = null, version = '02.00.00.00', thumbnail = null }) {
  const files = {};
  const byKey = new Map(parts.map((p, i) => [p.key, { ...p, sub: i * 2 + 1, id: i * 2 + 2, file: `3D/Objects/object_${i + 1}.model` }]));
  const rels = [], objects = [], items = [], settings = [], plateXml = [];
  let identify = 100;
  for (const p of byKey.values()) {
    files[p.file] = strToU8(`${HEAD}<model ${NS}>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n  <object id="${p.sub}" type="model">\n${meshXml(p.mesh)}  </object>\n </resources>\n <build/>\n</model>\n`);
    rels.push(` <Relationship Target="/${p.file}" Id="rel-${p.sub}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`);
    objects.push(`  <object id="${p.id}" type="model">\n   <components>\n    <component p:path="/${p.file}" objectid="${p.sub}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n   </components>\n  </object>`);
    const extra = Object.entries(p.settings || {}).map(([k, v]) => `    <metadata key="${esc(k)}" value="${esc(v)}"/>\n`).join('');
    settings.push(`  <object id="${p.id}">\n    <metadata key="name" value="${esc(p.name)}"/>\n    <metadata key="extruder" value="${p.extruder || 1}"/>\n${extra}    <part id="${p.sub}" subtype="normal_part">\n      <metadata key="name" value="${esc(p.name)}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n      <mesh_stat face_count="${p.mesh.index.length / 3}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n  </object>`);
  }
  const used = new Map();
  const placed = plates.map((plate, i) => {
    const [ox, oy] = plateOrigin(i, plates.length, bed);
    const inst = plate.items.map((it) => {
      const p = byKey.get(it.key);
      const c = Math.cos(it.angle), s = Math.sin(it.angle);
      items.push(`  <item objectid="${p.id}" transform="${[c, s, 0, -s, c, 0, 0, 0, 1, it.x + ox, it.y + oy, 0].map(num).join(' ')}" printable="1"/>`);
      const n = used.get(p.id) || 0;
      used.set(p.id, n + 1);
      const id = identify++;
      return { ...it, identify: id, xml: `    <model_instance>\n      <metadata key="object_id" value="${p.id}"/>\n      <metadata key="instance_id" value="${n}"/>\n      <metadata key="identify_id" value="${id}"/>\n    </model_instance>\n` };
    });
    plateXml.push(`  <plate>\n    <metadata key="plater_id" value="${i + 1}"/>\n    <metadata key="plater_name" value="${esc(plate.name || '')}"/>\n    <metadata key="locked" value="false"/>\n${inst.map((x) => x.xml).join('')}  </plate>`);
    return inst.map(({ xml, ...x }) => x);
  });
  files['3D/3dmodel.model'] = strToU8(`${HEAD}<model ${NS}>\n <metadata name="Application">BambuStudio-${version}</metadata>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <metadata name="Title">${esc(title)}</metadata>\n <resources>\n${objects.join('\n')}\n </resources>\n <build>\n${items.join('\n')}\n </build>\n</model>\n`);
  files['3D/_rels/3dmodel.model.rels'] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n${rels.join('\n')}\n</Relationships>\n`);
  files['Metadata/model_settings.config'] = strToU8(`${HEAD}<config>\n${settings.join('\n')}\n${plateXml.join('\n')}\n  <assemble>\n  </assemble>\n</config>\n`);
  if (config) files['Metadata/project_settings.config'] = strToU8(JSON.stringify(config, null, 4));
  if (thumbnail) files['Metadata/plate_1.png'] = [thumbnail, { level: 0 }];
  files['[Content_Types].xml'] = strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n <Default Extension="png" ContentType="image/png"/>\n <Default Extension="gcode" ContentType="text/x.gcode"/>\n</Types>\n`);
  const thumb = thumbnail ? '\n <Relationship Target="/Metadata/plate_1.png" Id="rel-2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>' : '';
  files['_rels/.rels'] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>${thumb}\n</Relationships>\n`);
  return { data: zipSync(files, { level: 4 }), placed };
}

export function read3mf(buf, filter = null) {
  const files = unzipSync(buf, filter ? { filter: (f) => filter(f.name) } : undefined);
  return { names: Object.keys(files), text: (n) => (files[n] ? strFromU8(files[n]) : null), bytes: (n) => files[n] || null };
}
