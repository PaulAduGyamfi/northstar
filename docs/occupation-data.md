# Job title suggestions

Northstar's [occupation catalog](../apps/web/src/occupation-titles.json) includes information
from the [O\*NET® 31.1 Database](https://www.onetcenter.org/database.html) by the U.S.
Department of Labor, Employment and Training Administration (USDOL/ETA), used under the
[CC BY 4.0 license](https://creativecommons.org/licenses/by/4.0/).
O\*NET® is a trademark of USDOL/ETA. Northstar has modified this information.
USDOL/ETA has not approved, endorsed, or tested these modifications.

The catalog contains 24,684 distinct job titles across all 23 major occupational groups.
The app also offers common titles, newer specialties and custom entries. It searches locally.

## How the list is built

The [generator](../scripts/generate-preference-titles.py) reads the
[Job Titles file](https://www.onetcenter.org/dictionary/31.1/excel/job_titles.html).
It groups titles by the first two digits of each occupation code and uses short group names.
It prioritizes titles from employer postings, workers, occupational experts,
professional associations, occupation coding requests and user suggestions. It takes up
to 12 more names per occupation from classification indexes and government sources,
favoring titles supported by several sources.

The generator turns simple plural headings into individual titles, such as
“Aerospace Engineer”. It removes parenthetical alternatives, expands standalone acronyms,
skips inverted labels and names over 100 characters, and keeps one entry per title.

## Rebuild the catalog

Run these commands from the repository root with Python 3.10 or later.
The generator verifies the original CSV against its SHA-256 digest before writing the catalog.

```sh
directory=$(mktemp -d)
curl -fsSL https://www.onetcenter.org/dl_files/database/db_31_1_csv/job_titles.csv -o "$directory/job_titles.csv"
python3 scripts/generate-preference-titles.py "$directory/job_titles.csv"
pnpm exec biome check apps/web/src/occupation-titles.json
```
