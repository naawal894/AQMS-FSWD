# Pakistan catalogue reconciliation

The [catalogue inventory](../app/city_catalogue.csv) accounts for the 108 Pakistani Hawanama entries in the 25 December 2026 handoff and the existing Mansehra row. The read-only feed refresh matched all 108 provider IDs, names, slugs and states and returned 69 current observations under the app's freshness rule. The inventory does not store those AQI readings.

| Disposition | Entries | Treatment |
| --- | ---: | --- |
| Retained | 8 | Keep existing names, coordinates, IDs and relationships. Seven have exact Hawanama identities. |
| Verified | 94 | Add the locality under its reviewed administrative region. Use its documented Hawanama identity and locality point. |
| Alias | 1 | Vihari shares the Vehari locality. Use Vehari's feed and expose Vihari in directory search. |
| Pending | 6 | Keep the feed label and reason for review. Assign no point, city ID or readings. |

## Sources and matching

- Provider identity and alternate feed labels come from [PAQI Hawanama](https://hawanama-152782825429.asia-south1.run.app/api/v1/cities), credited to Pakistan Air Quality Initiative under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The feed provides country, state, name, slug and ID. It does not provide a verified city coordinate or district.
- Locality coordinates are from the [GeoNames Pakistan extract](https://download.geonames.org/export/dump/PK.zip), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Each approved row records its GeoNames ID. These are populated-place points used for CAMS lookups and map markers. They do not identify Hawanama stations.
- Match names and GeoNames alternate names within the provider's administrative area. Use the main populated place where the corresponding named seat or municipality and district corroborate it. Keep similarly named plausible localities pending where the feed is insufficient. Use the [Pakistan Bureau of Statistics division and district concordance](https://www.pbs.gov.pk/wp-content/uploads/2020/07/List-of-Administrative-Districts-2023.pdf) for division scope, with the [Punjab local-government listings](https://lgcd.punjab.gov.pk/gujranwala-division), [Dera Ghazi Khan municipal list](https://lgcd.punjab.gov.pk/Dera_Gazi_Khan_Division), [Sindh census localities](https://www.pbs.gov.pk/wp-content/uploads/census_tables/tables/table_2_sindh_districts.pdf) and [Balochistan local-government listings](https://lgrd.gob.pk/city-tehsil-local-governments/) as checks. District labels use the division concordance and may reflect a parent district before a later subdivision.
- Azad Jammu & Kashmir, Gilgit-Baltistan and Islamabad Capital Territory occupy top-level geographic records in the existing schema. The directory calls this field **Province or territory**. Region access continues to follow named divisions or the existing Islamabad region.
- [Vehari and Vihari](https://www.geonames.org/1162813/vihari.html) resolve to one locality. [Baffa](https://www.geonames.org/1184020/baffa.html) is a separate town in Mansehra District, while Mansehra retains its original database row. Review the CSV notes for unresolved names.

Run `python -m app.seed` after migrations to add the verified catalogue. Repeating the seed reuses rows under their reviewed parents. If a matching name or known alias is already present under a different identity in the same province, the seed rolls back and reports the conflict for review.

## Follow-up on ambiguous locations

[Hawanama Sahiwal](https://hawanama-dashboard.web.app/city/sahiwal/) identifies a city point at 30.67545 N, 73.0909 E. Its [Sahiwal Station](https://hawanama-dashboard.web.app/station/6eed2e1b3a06ef6a/), [Arra Tulla Road](https://hawanama-dashboard.web.app/station/7b0afe37f5a355a8/) and [college](https://hawanama-dashboard.web.app/station/a0b02c48827a7164/) corroborate the Sahiwal Division location. The catalogue uses the published aggregate point.

Six entries still need direct provider clarification. [Kamra](https://hawanama-dashboard.web.app/city/kamra/) lists a Kotli Sattian school. [Hadali](https://hawanama-dashboard.web.app/city/hadali/) lists Suchetgarh, RS Pura. [Alipur](https://hawanama-dashboard.web.app/city/alipur/) mixes cross-border locations. [Aliabad](https://hawanama-dashboard.web.app/city/aliabad/), [Mangla](https://hawanama-dashboard.web.app/city/mangla/) and [Mohmand Agency](https://hawanama-dashboard.web.app/city/mohmand-agency/) lack an unambiguous matching point. These labels remain searchable for national roles without assigning unverified readings.
