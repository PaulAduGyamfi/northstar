#!/usr/bin/env bash
# Self-test for the personal-data commit check's denylist (NS-472). Run from the repo root:
#   bash scripts/test-check-personal-data.sh
# It never names a denylisted word: it adds a test-only hash to a copy of the list, in a
# temporary folder, and checks the copied script against files that hold or lack that word.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -r -- "$work"' EXIT
cp "$here/check-personal-data.sh" "$here/check-denylist.py" "$here/personal-denylist.sha256" "$work/"
# A made-up word and phrase that appear nowhere else.
printf %s "zorblax" | sha256sum | cut -d' ' -f1 >>"$work/personal-denylist.sha256"
printf %s "quintel harbor" | sha256sum | cut -d' ' -f1 >>"$work/personal-denylist.sha256"

failed=0
expect() {
  local want=$1 name=$2 file=$3 out
  if out=$(bash "$work/check-personal-data.sh" "$file" 2>&1); then got=0; else got=1; fi
  if [[ "$got" != "$want" ]]; then
    echo "FAIL: $name (exit $got, wanted $want): $out"; failed=1
  else
    echo "ok: $name"
  fi
  # A finding names the file and line, never the word.
  if grep -qi -e zorblax -e quintel <<<"$out"; then echo "FAIL: $name printed the word"; failed=1; fi
}

printf 'Plain text with nothing personal.\n' >"$work/clean.md"
expect 0 "a clean file passes" "$work/clean.md"

printf 'line one\nWorked at ZORBLAX for years.\n' >"$work/word.md"
expect 1 "a denylisted word fails, whatever its case" "$work/word.md"

printf '<b>Quintel-Harbor</b> v0.4\n' >"$work/phrase.html"
expect 1 "a denylisted phrase fails across punctuation" "$work/phrase.html"

printf 'Quintel\nHarbor\n' >"$work/broken.md"
expect 1 "a phrase split across lines fails" "$work/broken.md"

printf 'zorblaxian is a longer word\n' >"$work/longer.md"
expect 0 "a longer word that only starts with it passes" "$work/longer.md"

printf 'const zorblaxRepo = 1;\n' >"$work/camel.ts"
expect 1 "a word inside a camelCase identifier fails" "$work/camel.ts"

printf 'import { QuintelHarbor } from "./x";\n' >"$work/joined.ts"
expect 1 "a phrase joined into one CamelCase name fails" "$work/joined.ts"

printf 'Worked at Zorbl\xe2\x80\x8bax and \xef\xbd\x9aorblax.\n' >"$work/hidden.md"
expect 1 "a zero-width space or fullwidth letter doesn't hide a word" "$work/hidden.md"

printf 'Caf\xe9 owner, then ZORBLAX.\n' >"$work/latin1.txt"
expect 1 "a text file that isn't UTF-8 is still checked" "$work/latin1.txt"

# Public diagnostics must not connect applications to real employers (NS-506).
mkdir -p "$work/docs" "$work/specs/NS-000"
example="$work/specs/NS-000/spec.md"
printf "One test.\nZyfax’s Ashby\nform timed out.\n" >"$example"
expect 1 "a named form across lines fails" "$example"
if result=$(bash "$work/check-personal-data.sh" "$example" 2>&1) ||
    [[ $result != "$example:2:"* || $result == *Zyfax* ]]; then
  echo "FAIL: expected a file and line without the employer"; failed=1
fi
for phrase in "In the fill-only run (Zyfax, West Harbor)." "after 61.1 s (Zyfax)." \
    "on every load (Zyfax)" "Zyfax's university question" "I applied to Zyfax." \
    "Paul applied at West Harbor." "Paul (2026-01-01) wants to apply to Zyfax." "See /careers/Login?jobId=123456"; do
  printf '%s\n' "$phrase" >"$work/docs/note.md"
  expect 1 "an attributed diagnostic or a posting ID fails" "$work/docs/note.md"
done
printf "%s\n" "Ashby's job page, Lever's university question and an Oracle form." \
    'A fill-only run (Lever, Ashby).' \
    'Match careers.example.com. Login?jobId=<id>. 20 s (RES-005).' \
    'A Lever form with a company field. The first form’s university question.' >"$example"
expect 0 "vendors, technical references and anonymous diagnostics pass" "$example"
printf 'One fill-only run (Lever,\nZyfax).\n' >"$example"
expect 1 "a vendor does not hide a second name on the next line" "$example"
printf "Zyfax's Ashby form.\n" >"$work/test.ts"
expect 0 "the application check is limited to public docs and specs" "$work/test.ts"

printf '# only a comment\n' >"$work/personal-denylist.sha256"
expect 1 "an empty denylist fails instead of passing everything" "$work/clean.md"

rm "$work/personal-denylist.sha256"
expect 1 "a missing denylist fails instead of passing everything" "$work/clean.md"

exit $failed
