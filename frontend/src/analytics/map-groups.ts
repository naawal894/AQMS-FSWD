export type ProjectedCity = {id: number; x: number; y: number};

// Distances are in projected CSS pixels, independent of the viewport origin.
// Nearest-first merging keeps the same hierarchy when zoom changes scale.
export function groupCityPoints(points: ProjectedCity[], spacing = 54) {
  const groups = [...points].sort((a, b) => a.id - b.id)
    .map(({id, x, y}) => ({ids: [id], x, y}));
  while (groups.length > 1) {
    let nearest = spacing * spacing;
    let left = -1, right = -1;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i], b = groups[j];
        const distance = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (distance < nearest) {
          nearest = distance;
          left = i;
          right = j;
        }
      }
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
