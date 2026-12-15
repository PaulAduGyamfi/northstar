"""Rebuild international job location hints from a local GeoNames dump.

Source and attribution: https://www.geonames.org/ (CC BY 4.0)
https://creativecommons.org/licenses/by/4.0/
See docs/geonames.md for the inputs, changes, and refresh commands.
"""

import argparse
import json
from pathlib import Path
from zipfile import ZipFile


OUTPUT = Path(__file__).resolve().parents[1] / "apps/web/src/places-world.json"
# The Census list covers the US and Puerto Rico. GeoNames also retains two
# defunct country codes, Serbia and Montenegro and the Netherlands Antilles.
EXCLUDE = {"US", "PR", "CS", "AN"}
AUSTRALIA = {
    "01": "ACT",
    "02": "NSW",
    "03": "NT",
    "04": "QLD",
    "05": "SA",
    "06": "TAS",
    "07": "VIC",
    "08": "WA",
}


def names(path, column):
    result = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            cells = line.split("\t")
            result[cells[0]] = cells[column].strip()
    return result


def catalog(directory):
    countries = names(directory / "countryInfo.txt", 4)
    countries["NL"] = "Netherlands"
    regions = names(directory / "admin1CodesASCII.txt", 1)
    cities = {}
    with ZipFile(directory / "cities15000.zip") as archive, archive.open("cities15000.txt") as rows:
        for row in rows:
            fields = row.decode("utf-8").split("\t")
            name, feature, code, region = fields[1].strip(), fields[7], fields[8], fields[10]
            people = int(fields[14])
            # Skip abandoned, historical and destroyed settlements. Keep
            # capitals with missing population data at the end of the list.
            if code in EXCLUDE or feature in {"PPLQ", "PPLH", "PPLW"}:
                continue
            if not people and feature != "PPLC":
                continue
            suffix = countries[code]
            if code == "GB":
                suffix = "UK"
            elif code == "CA":
                suffix = regions[f"CA.{region}"]
            elif code == "AU":
                suffix = AUSTRALIA[region]
            if name == suffix:
                continue  # e.g. Singapore is already a standalone choice
            label = f"{name}, {suffix}"
            key = label.casefold()
            if key not in cities or people > cities[key][0]:
                cities[key] = people, label

    country_names = {name for code, name in countries.items() if code not in EXCLUDE}
    region_names = {name for code, name in regions.items() if code[:2] not in EXCLUDE}
    # Avoid collisions such as Montana or Florida with the US state picker.
    us_states = {name for code, name in regions.items() if code.startswith("US.")}
    ranked = sorted(cities.values(), key=lambda item: (-item[0], item[1]))
    return {
        "cities": [label for _, label in ranked],
        "countries": sorted(country_names),
        "regions": sorted(region_names - country_names - us_states),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory with the three GeoNames files")
    data = catalog(parser.parse_args().directory)
    output = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if len(output.encode("utf-8")) > 1024 * 1024:
        parser.error("Catalog exceeds the 1 MiB repository limit.")
    OUTPUT.write_text(output, encoding="utf-8")
