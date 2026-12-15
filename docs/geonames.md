# International place suggestions

Northstar uses a local extract of [GeoNames](https://www.geonames.org/) data,
licensed under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/).
The [GeoNames gazetteer documentation](https://download.geonames.org/export/dump/readme.txt)
describes the fields and license. The data comes without a guarantee of accuracy or completeness.

The December 15, 2026 extract covers capitals, cities and some smaller areas from
`cities15000.zip`, plus country, territory and region names. The generator removes historical,
destroyed and abandoned settlements, combines duplicate labels and orders cities by population.
US and Puerto Rico locations come from the separate Census list. Canadian labels include the
province or territory, Australian labels use state or territory codes, and UK cities use “UK”.
All other city labels include the country or territory.

## Refresh the list

Run these commands from the repository root with Python 3. The input files change daily.
The generator reads the local copies and writes `apps/web/src/places-world.json`.
The app never sends searches to GeoNames.

```sh
directory=$(mktemp -d)
for file in cities15000.zip countryInfo.txt admin1CodesASCII.txt; do
  curl -fsSL "https://download.geonames.org/export/dump/$file" -o "$directory/$file"
done
python3 scripts/generate-preference-world.py "$directory"
pnpm exec biome check apps/web/src/places-world.json
```
