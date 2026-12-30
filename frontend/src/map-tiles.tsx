export const DEFAULT_STREET_TILE_URL =
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_STREET_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
export const DEFAULT_STREET_MAX_NATIVE_ZOOM = 17;
export const DEFAULT_STREET_MAX_ZOOM = 17;

export type TileConfig = {
  tileUrl: string | undefined;
  attribution: string | undefined;
  maxNativeZoom: number;
  maxZoom: number;
  mode: "default" | "custom" | "unattributed" | "offline";
};

export function resolveTileConfig(
  rawUrl: string | undefined = import.meta.env.VITE_TILE_URL as string | undefined,
  rawAttribution: string | undefined = import.meta.env.VITE_TILE_ATTRIBUTION as string | undefined,
): TileConfig {
  const tileUrl = rawUrl?.trim() || undefined;
  const attribution = rawAttribution?.trim() || undefined;
  if (tileUrl && /^(off|none)$/i.test(tileUrl)) {
    return {tileUrl: undefined, attribution: undefined, maxNativeZoom: 17, maxZoom: 17, mode: "offline"};
  }
  if (tileUrl && attribution) {
    return {tileUrl, attribution, maxNativeZoom: 18, maxZoom: 18, mode: "custom"};
  }
  if (tileUrl && !attribution) {
    return {tileUrl: undefined, attribution: undefined, maxNativeZoom: 17, maxZoom: 17, mode: "unattributed"};
  }
  return {
    tileUrl: DEFAULT_STREET_TILE_URL,
    attribution: DEFAULT_STREET_ATTRIBUTION,
    maxNativeZoom: DEFAULT_STREET_MAX_NATIVE_ZOOM,
    maxZoom: DEFAULT_STREET_MAX_ZOOM,
    mode: "default",
  };
}
