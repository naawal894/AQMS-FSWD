# Map geography and boundary provenance

Local geometry lives in [pakistan-admin1.json](../frontend/src/data/pakistan-admin1.json) and is exported through [pakistan-boundary.ts](../frontend/src/pakistan-boundary.ts). No political boundaries are hand-drawn.

## Sources

### Administrative boundaries (ADM1 polygons)
- **Dataset:** geoBoundaries `PAK-ADM1-70912109` (simplified GeoJSON)
- **Year represented:** 2019
- **Source updated:** 2023-01-19 | **Build date:** 2026-11-02
- **Snapshot URL:** `https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/PAK/ADM1/geoBoundaries-PAK-ADM1_simplified.geojson`
- **License:** Public Domain
- **Attribution:** `geoBoundaries (PAK-ADM1)`
- **Simplification:** geoBoundaries simplified geometry with coordinates rounded to 4 decimal places WGS84 (~11 m), preserving polygon holes, multipolygons, and closed rings.

### Disputed boundary linework (northern / Kashmir extent)
- **Dataset:** Natural Earth 1:10m `ne_10m_admin_0_boundary_lines_land`
- **Source URL:** `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_boundary_lines_land.geojson`
- **License:** Public Domain
- **Attribution:** `Natural Earth`
- **Filtering:** Features bordering Pakistan (`ADM0_LEFT` or `ADM0_RIGHT` = `Pakistan`) classified as `Line of control (please verify)`, `Indefinite (please verify)`, or `Indeterminant frontier` within `72.0–79.0°E, 32.0–37.5°N`, rounded to 4 decimal places WGS84.

## Included administrative units

| ISO | Name | Map status |
| --- | --- | --- |
| `PK-PB` | Punjab | `province` |
| `PK-SD` | Sindh | `province` |
| `PK-KP` | Khyber Pakhtunkhwa | `province` |
| `PK-BA` | Balochistan | `province` |
| `PK-IS` | Islamabad Capital Territory | `territory` |
| `PK-JK` | Azad Jammu and Kashmir | `administered` (dashed border) |
| `PK-GB` | Gilgit-Baltistan | `administered` (dashed border) |

## Tile conflicts and coordinate validation

- **Default basemap:** Esri `World_Shaded_Relief` renders elevation/relief only and contains no baked-in political boundaries or labels, so it does not conflict with the local GeoJSON overlays.
- **Coordinate order:** GeoJSON stores WGS84 `[longitude, latitude]`; Leaflet markers and `CoordinatePickerMap` use `[latitude, longitude]`.
- **Containment checks:** Automated in [test_map_geography.py](../tests/test_map_geography.py), covering Muzaffarabad and Mirpur (`PK-JK`), Gilgit and Skardu (`PK-GB`), Islamabad (`PK-IS`), Lahore (`PK-PB`), Karachi (`PK-SD`), Peshawar (`PK-KP`), Quetta (`PK-BA`), and every verified coordinate row in [city_catalogue.csv](../app/city_catalogue.csv).
