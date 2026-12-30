import L from "leaflet";
import { PAKISTAN_BOUNDARY_ATTRIBUTION, pakistanAdminBoundaries, pakistanDisputedLines } from "./pakistan-boundary";
import type { AdminUnitProperties } from "./pakistan-boundary";

export function createCityMapBoundaries(hasTiles: boolean) {
  const boundary = L.geoJSON(pakistanAdminBoundaries, {
    interactive: false,
    attribution: PAKISTAN_BOUNDARY_ATTRIBUTION,
    style: feature => {
      const administered = (feature?.properties as AdminUnitProperties | undefined)?.status === "administered";
      return administered
        ? {color: "#0f4c3f", weight: 1.3, dashArray: "4 3", fillColor: "#2b7a68", fillOpacity: hasTiles ? 0.12 : 0.25}
        : {color: "#0f4c3f", weight: 1.25, fillColor: "#1f6d5c", fillOpacity: hasTiles ? 0.1 : 0.22};
    },
  });
  const disputed = L.geoJSON(pakistanDisputedLines, {
    interactive: false,
    style: {color: "#8c4a27", weight: 1.9, dashArray: "6 4", opacity: 0.9},
  });
  return {boundary, disputed};
}
