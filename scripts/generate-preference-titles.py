"""Build the offline title catalog from a local O*NET® 31.1 Job Titles CSV.

Source, attribution and reproduction steps are in docs/occupation-data.md.
"""

import csv
import hashlib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path


SOURCE_SHA256 = "32b194d7e85f89ae65000462099d5b8c7c0627795fa932b8d0cb56ad81f0003b"
OUTPUT = Path(__file__).resolve().parents[1] / "apps/web/src/occupation-titles.json"
GROUPS = {
    "11": "Management",
    "13": "Business and finance",
    "15": "Technology and math",
    "17": "Architecture and engineering",
    "19": "Science and research",
    "21": "Community and social services",
    "23": "Legal",
    "25": "Education and libraries",
    "27": "Arts, media and sports",
    "29": "Healthcare",
    "31": "Healthcare support",
    "33": "Public safety",
    "35": "Food and hospitality",
    "37": "Cleaning and grounds",
    "39": "Personal care and services",
    "41": "Sales and retail",
    "43": "Office and administrative support",
    "45": "Agriculture, fishing and forestry",
    "47": "Construction and extraction",
    "49": "Maintenance and repair",
    "51": "Manufacturing and production",
    "53": "Transportation and logistics",
    "55": "Military",
}


def occupation_title(occupation: str) -> str | None:
    # Some main jobs (e.g. Aerospace Engineer) only occur as a plural heading.
    # Skip umbrella labels, compound headings and inverted titles.
    title = re.split(r", (?:Except|Including|Postsecondary|General)\b", occupation)[0]
    if not title.endswith("s") or title == "Special Forces":
        return None
    if re.search(r",|--|/|\b(and|or|of)\b", title):
        return None
    if title.endswith("ies"):
        return title[:-3] + "y"
    if title.endswith("Midwives"):
        return title[:-3] + "fe"
    return title[:-1]


def generate(source: Path) -> dict[str, list[str]]:
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError("Expected the original O*NET® 31.1 Job Titles CSV")
    candidates = []
    extras = defaultdict(list)
    headings = {}
    with source.open(encoding="utf-8", newline="") as csv_file:
        for row in csv.DictReader(csv_file):
            code = row["O*NET-SOC Code"]
            headings[code] = row["Title"]
            sources = set(row["Source(s)"].split(","))
            title = row["Job Title"]
            if row["Short Title"]:
                # Keep "AI Engineer" but expand a standalone acronym such as CEO.
                title, _, alternative = title.partition(" (")
                if title.isupper():
                    title = alternative.removesuffix(")")
            title = " ".join(title.split())
            if not 1 < len(title) <= 100 or (", " in title and " and " not in title):
                continue
            # Prefer names people use for their own jobs and in actual postings.
            primary = bool(sources & {"01", "02", "03", "09", "10"})
            weight = 2 * ("10" in sources) + ("02" in sources)
            entry = (-weight, -len(sources), len(title), title, code)
            if primary:
                candidates.append(entry)
            else:
                extras[code].append(entry)

    # A few classification codes have hundreds of historical variants. Give
    # every occupation a small allowance for additional corroborated titles.
    for code, heading in headings.items():
        if title := occupation_title(heading):
            candidates.append((-4, 0, len(title), title, code))
        candidates.extend(sorted(extras[code])[:12])

    groups = {name: [] for name in GROUPS.values()}
    seen = set()
    for _, _, _, title, code in sorted(candidates):
        key = title.casefold()
        if key not in seen:
            seen.add(key)
            groups[GROUPS[code[:2]]].append(title)
    return groups


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 scripts/generate-preference-titles.py path/to/job_titles.csv")
    catalog = generate(Path(sys.argv[1]))
    OUTPUT.write_bytes((json.dumps(catalog, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
