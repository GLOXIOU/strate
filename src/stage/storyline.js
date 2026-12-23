export function storyline(all, kept) {
  const start = all.findLastIndex((x) => x.e.type === 'reset') + 1;
  const list = all.slice(start);
  const idOf = (e) => e.part?.id || e.part;
  const born = new Map();
  list.forEach((x, i) => { if (x.e.type === 'part' && x.e.fresh) born.set(x.e.part.id, i); });
  const tools = list.findLastIndex((x) => x.e.type === 'hardware' && !x.e.items.length);
  return list.filter((x, i) => {
    const { e } = x;
    if (e.type === 'hardware') return i > tools;
    if (e.type === 'remove' || e.type === 'end') return false;
    const id = idOf(e);
    return (!kept.size || kept.has(id)) && i >= (born.get(id) ?? 0);
  });
}
