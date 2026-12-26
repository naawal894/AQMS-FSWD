export type ProjectedCity = {id: number; x: number; y: number};

// Distances are in projected CSS pixels, independent of the viewport origin.
// Pre-bin large catalogues in small cells before the exact collision pass.
export function groupCityPoints(points: ProjectedCity[], spacing = 54) {
  let groups = [...points].sort((a, b) => a.id - b.id)
    .map(({id, x, y}) => ({ids: [id], x, y}));
  if (spacing <= 0) return groups;
  if (points.length > 200) {
    const cells = new Map<string, typeof groups[number]>();
    const origin = groups[0];
    const x0 = origin.x, y0 = origin.y;
    for (const point of groups) {
      const key = Math.floor(2 * (point.x - x0) / spacing) + ":" + Math.floor(2 * (point.y - y0) / spacing);
      const cell = cells.get(key);
      if (!cell) cells.set(key, point);
      else {
        cell.ids.push(point.ids[0]);
        cell.x += (point.x - cell.x) / cell.ids.length;
        cell.y += (point.y - cell.y) / cell.ids.length;
      }
    }
    groups = [...cells.values()];
  }
  while (groups.length > 1) {
    let nearest = spacing * spacing;
    let left = -1, right = -1;
    const index = new Map<string, number[]>();
    for (let i = groups.length - 1; i >= 0; i--) {
      const a = groups[i];
      const x = Math.floor(a.x / spacing), y = Math.floor(a.y / spacing);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const j of index.get((x + dx) + ":" + (y + dy)) ?? []) {
          const b = groups[j];
          const distance = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
          if (distance < nearest) {
            nearest = distance;
            left = i;
            right = j;
          }
        }
      }
      const cell = x + ":" + y;
      if (!index.has(cell)) index.set(cell, []);
      index.get(cell)!.push(i);
    }
    if (left < 0) break;
    const a = groups[left], b = groups[right];
    const weight = b.ids.length / (a.ids.length + b.ids.length);
    a.x += (b.x - a.x) * weight;
    a.y += (b.y - a.y) * weight;
    a.ids.push(...b.ids);
    groups.splice(right, 1);
  }
  return groups;
}
