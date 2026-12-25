import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "frontend" / "src" / "data" / "pakistan-admin1.json"
CATALOGUE_PATH = ROOT / "app" / "city_catalogue.csv"

EXPECTED_ISO = {"PK-PB", "PK-SD", "PK-KP", "PK-BA", "PK-IS", "PK-JK", "PK-GB"}


def _point_in_ring(lon: float, lat: float, ring: list[list[float]]) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-15) + xi):
            inside = not inside
        j = i
    return inside


def _point_in_geometry(lon: float, lat: float, geometry: dict) -> bool:
    polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
    for polygon in polygons:
        if _point_in_ring(lon, lat, polygon[0]) and not any(
            _point_in_ring(lon, lat, hole) for hole in polygon[1:]
        ):
            return True
    return False


def _load_geography() -> dict:
    return json.loads(DATA_PATH.read_text(encoding="utf-8"))


def test_admin_units_and_rings_valid():
    data = _load_geography()
    features = data["adminUnits"]["features"]
    isos = {feature["properties"]["iso"] for feature in features}
    assert isos == EXPECTED_ISO

    for feature in features:
        geom = feature["geometry"]
        assert geom["type"] in {"Polygon", "MultiPolygon"}
        polygons = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        for polygon in polygons:
            for ring in polygon:
                assert len(ring) >= 4
                assert ring[0] == ring[-1], f"Unclosed ring in {feature['properties']['iso']}"
                for lon, lat in ring:
                    assert 60.0 <= lon <= 79.0
                    assert 23.0 <= lat <= 38.0


def test_disputed_lines_present_in_northern_extent():
    data = _load_geography()
    features = data["disputedLines"]["features"]
    assert len(features) >= 1
    for feature in features:
        geom = feature["geometry"]
        assert geom["type"] in {"LineString", "MultiLineString"}
        lines = [geom["coordinates"]] if geom["type"] == "LineString" else geom["coordinates"]
        assert any(
            72.0 <= lon <= 79.0 and 32.0 <= lat <= 37.5
            for line in lines
            for lon, lat in line
        )


def test_key_cities_in_expected_admin_units():
    features = _load_geography()["adminUnits"]["features"]
    cases = [
        ("Muzaffarabad", 34.37002, 73.47082, "PK-JK"),
        ("Mirpur", 33.14782, 73.75187, "PK-JK"),
        ("Gilgit", 35.91869, 74.31245, "PK-GB"),
        ("Skardu", 35.29787, 75.63372, "PK-GB"),
        ("Islamabad", 33.6844, 73.0479, "PK-IS"),
        ("Lahore", 31.5204, 74.3587, "PK-PB"),
        ("Karachi", 24.8607, 67.0011, "PK-SD"),
        ("Peshawar", 34.0151, 71.5249, "PK-KP"),
        ("Quetta", 30.1798, 66.975, "PK-BA"),
    ]
    for name, lat, lon, expected in cases:
        hits = [f["properties"]["iso"] for f in features if _point_in_geometry(lon, lat, f["geometry"])]
        assert hits == [expected], f"{name} matched {hits}, expected [{expected}]"


def test_all_catalogue_coordinates_contained():
    features = _load_geography()["adminUnits"]["features"]
    checked = 0
    outside = []
    with CATALOGUE_PATH.open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if not row.get("latitude") or not row.get("longitude"):
                continue
            checked += 1
            lat, lon = float(row["latitude"]), float(row["longitude"])
            hits = [f["properties"]["iso"] for f in features if _point_in_geometry(lon, lat, f["geometry"])]
            if not hits:
                outside.append((row.get("city") or row.get("provider_name"), lat, lon))
    assert checked >= 90
    assert outside == [], f"Catalogue cities outside admin boundaries: {outside}"
