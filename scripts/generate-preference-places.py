"""Rebuild apps/web/src/places-us.json from public-domain U.S. Census Bureau data.

Download these three files into one directory and run
python3 scripts/generate-preference-places.py /path/to/that/directory

2024 Gazetteer Files, Places and County Subdivisions
https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip
https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_cousubs_national.zip
2020–2024 American Community Survey 5-year estimates, B01003 (Total Population)
https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-b01003.dat

Population is only used to order suggestions. The app needs no Census API key.
"""

import argparse
import csv
import io
import json
import re
import unicodedata
from pathlib import Path
from zipfile import ZipFile

OUTPUT = Path(__file__).resolve().parents[1] / "apps/web/src/places-us.json"

# Some consolidated governments and CDPs have a longer legal name than
# employers use. Keep the familiar name for the saved job preference.
COMMON_NAMES = {
    "Anaconda-Deer Lodge County": "Anaconda",
    "Athens-Clarke County": "Athens",
    "Augusta-Richmond County": "Augusta",
    "Butte-Silver Bow": "Butte",
    "Cusseta-Chattahoochee County": "Cusseta",
    "El Paso de Robles (Paso Robles)": "Paso Robles",
    "Georgetown-Quitman County": "Georgetown",
    "Hartsville/Trousdale County": "Hartsville",
    "Islamorada, Village of Islands": "Islamorada",
    "Lexington-Fayette": "Lexington",
    "Louisville/Jefferson County": "Louisville",
    "Lynchburg, Moore County": "Lynchburg",
    "Macon-Bibb County": "Macon",
    "Nashville-Davidson": "Nashville",
    "San Buenaventura (Ventura)": "Ventura",
    "Urban Honolulu": "Honolulu",
}


def place_name(name):
    # Only strip legal descriptors at the end. Preserve names like Carson City.
    name = re.sub(
        r" (city and borough|CDP|city|town|village|borough|municipality|corporation|"
        r"(?:metro |charter )?township|comunidad|zona urbana|urban county|"
        r"(?:unified|metro|metropolitan|consolidated) government)$",
        "",
        name.removesuffix(" (balance)"),
    )
    return unicodedata.normalize("NFC", COMMON_NAMES.get(name, name))


def gazetteer(path):
    with ZipFile(path) as archive, archive.open(archive.namelist()[0]) as data:
        yield from csv.DictReader(io.TextIOWrapper(data, encoding="utf-8"), delimiter="\t")


def places(directory):
    with (directory / "acsdt5y2024-b01003.dat").open(encoding="utf-8") as source:
        population = {
            row["GEO_ID"]: int(row["B01003_E001"])
            for row in csv.DictReader(source, delimiter="|")
            if row["GEO_ID"].startswith(("1600000US", "0600000US"))
        }
    ranks = {}
    for kind, prefix in [("place", "1600000US"), ("cousubs", "0600000US")]:
        for row in gazetteer(directory / f"2024_Gaz_{kind}_national.zip"):
            name = row["NAME"]
            # Towns, active townships and NYC boroughs can be absent from
            # the places file. Skip administrative districts and precincts.
            if kind == "cousubs" and not (
                name.endswith((" town", " borough"))
                or (name.endswith(" township") and row["FUNCSTAT"] in {"A", "B", "C"})
            ):
                continue
            key = (place_name(name), row["USPS"])
            # The same label can refer to a town, a village, and a CDP.
            ranks[key] = max(ranks.get(key, 0), population.get(prefix + row["GEOID"], 0))
    return sorted(ranks, key=lambda key: (-ranks[key], key))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory containing the three Census files")
    rows = places(parser.parse_args().directory)
    lines = (json.dumps(row, ensure_ascii=False) for row in rows)
    output = "[\n  " + ",\n  ".join(lines) + "\n]\n"
    if len(output.encode("utf-8")) > 1024 * 1024:
        parser.error("Catalog exceeds the 1 MiB repository limit.")
    OUTPUT.write_text(output, encoding="utf-8")
