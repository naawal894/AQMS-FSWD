"""Reviewed locality and Hawanama identities for the AQMS catalogue."""

import csv
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class CatalogueEntry:
    provider_id: int | None
    provider_name: str
    provider_slug: str
    provider_state: str
    status: str
    city: str
    province: str
    region: str
    coordinates: tuple[float, float] | None
    note: str

    @property
    def locality(self) -> tuple[str, str, str]:
        return self.province, self.region, self.city


def load_catalogue() -> tuple[CatalogueEntry, ...]:
    with Path(__file__).with_suffix(".csv").open(encoding="utf-8", newline="") as file:
        return tuple(CatalogueEntry(
            provider_id=int(row["provider_id"]) if row["provider_id"] else None,
            provider_name=row["provider_name"], provider_slug=row["provider_slug"],
            provider_state=row["provider_state"], status=row["status"],
            city=row["city"], province=row["province"], region=row["region"],
            coordinates=(float(row["latitude"]), float(row["longitude"])) if row["status"] == "verified" else None,
            note=row["note"],
        ) for row in csv.DictReader(file))


CATALOGUE = load_catalogue()
