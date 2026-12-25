import type { FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon } from "geojson";
import rawGeography from "./data/pakistan-admin1.json";

export type AdminUnitProperties = {
  iso: string;
  name: string;
  sourceName: string;
  status: "province" | "territory" | "administered";
};

export type DisputedLineProperties = {
  name: string;
  featureClass: string;
  left: string | null;
  right: string | null;
};

export const PAKISTAN_BOUNDARY_ATTRIBUTION = rawGeography.metadata.attribution;

export const pakistanAdminBoundaries =
  rawGeography.adminUnits as unknown as FeatureCollection<Polygon | MultiPolygon, AdminUnitProperties>;

export const pakistanDisputedLines =
  rawGeography.disputedLines as unknown as FeatureCollection<LineString | MultiLineString, DisputedLineProperties>;

export const pakistanBoundary = pakistanAdminBoundaries;
