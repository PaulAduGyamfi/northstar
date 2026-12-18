#!/usr/bin/env python3
"""Fail on words from Paul's real life (past employers, side projects) in a public repo (NS-472).

The denylist holds SHA-256 hashes, never the words, so the list itself republishes nothing.
Each file is read as text, lowercased and split into words (runs of letters and digits). Every
word and every run of up to MAX_WORDS words, joined by single spaces, is hashed and compared.
Text is NFKC-normalized and invisible format characters are dropped first, and a camelCase
identifier is read both whole and split ("fooBar" and "foo bar"). A match prints the file and
line only, never the word. Called by check-personal-data.sh.
"""

import hashlib
import re
import sys
import unicodedata
from bisect import bisect_right
from pathlib import Path

# The longest denylisted phrase, in words. A longer phrase needs this raised.
MAX_WORDS = 3
DENYLIST = Path(__file__).with_name("personal-denylist.sha256")
WORD = re.compile(r"[a-z0-9]+")


def load_hashes() -> set[str]:
    # A missing or empty list must fail loudly: an absent list would pass every file.
    hashes = set()
    try:
        listed = DENYLIST.read_text(encoding="utf-8")
    except FileNotFoundError:
        sys.exit(f"{DENYLIST.name}: the denylist is missing")
    for raw in listed.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if not re.fullmatch(r"[0-9a-f]{64}", line):
            sys.exit(f"{DENYLIST.name}: not a SHA-256 hash: {line[:20]}")
        hashes.add(line)
    if not hashes:
        sys.exit(f"{DENYLIST.name}: the denylist is empty")
    return hashes


CAMEL = re.compile(r"([a-z0-9])([A-Z])")


def clean(text: str) -> str:
    # Fullwidth letters fold to plain ones; zero-width and other format characters vanish, so
    # neither can hide a word by accident.
    folded = unicodedata.normalize("NFKC", text)
    return "".join(ch for ch in folded if unicodedata.category(ch) != "Cf")


def hits(text: str, hashes: set[str]) -> list[int]:
    # Lines whose words (or a phrase starting on them) hash to a listed entry.
    lines = clean(text).splitlines()
    whole = [line.lower() for line in lines]
    split = [CAMEL.sub(r"\1 \2", line).lower() for line in lines]
    return sorted(set(stream_hits(whole, hashes)) | set(stream_hits(split, hashes)))


def stream_hits(lines: list[str], hashes: set[str]) -> list[int]:
    # A phrase may run across a line break, so words are taken from the whole file with their
    # line numbers.
    words: list[tuple[str, int]] = []
    for number, line in enumerate(lines, start=1):
        words.extend((match.group(), number) for match in WORD.finditer(line))
    found = []
    for start in range(len(words)):
        phrase = ""
        for size in range(MAX_WORDS):
            if start + size >= len(words):
                break
            phrase = words[start][0] if size == 0 else f"{phrase} {words[start + size][0]}"
            if hashlib.sha256(phrase.encode()).hexdigest() in hashes:
                found.append(words[start][1])
    return found


# NS-506: catch attribution in public diagnostics without keeping a list of targets.
# Use the word just before a possessive (the last word of a multi-word employer).
VENDORS = {"Ashby", "Lever", "Greenhouse", "Oracle", "Workday", "SmartRecruiters",
           "Avature", "Northstar", "LinkedIn"}
NAME = r"[A-Z][\w&.-]*[a-zA-Z0-9]"
ATTRIBUTION = re.compile(
    rf"\b(?P<owner>{NAME})['’]s\s+(?:(?:Ashby|Lever|Greenhouse|Workday|Oracle)\s+form"
    r"|university question|careers page|live posting|job page)\b"
    r"|\b(?:I|Paul)(?: \(\d{4}-\d{2}-\d{2}\))?\s+(?:applied|am applying|wants to apply)"
    rf"\s+(?:to|at)\s+(?P<target>{NAME})"
    r"|\b(?:fill-only run|every load|\d+(?:\.\d+)? s)\s+\("
    rf"(?P<label>{NAME}(?:[\s,]+{NAME}){{0,4}})\)"
    r"|[?&]jobId=\d{4,}\b"
)


def diagnostic_hits(text: str) -> list[int]:
    normalized = clean(text)
    breaks = [m.start() for m in re.finditer("\n", normalized)]
    lines = set()
    for match in ATTRIBUTION.finditer(normalized):
        if (match["owner"] or match["target"]) in VENDORS:
            continue
        if match["label"] and all(
            token in VENDORS or re.fullmatch(r"[A-Z]+-\d+", token)
            for token in re.split(r"[\s,]+", match["label"])
        ):
            continue
        lines.add(bisect_right(breaks, match.start()) + 1)
    return sorted(lines)


def main(paths: list[str]) -> int:
    hashes = load_hashes()
    status = 0
    for path in paths:
        file = Path(path)
        # The list itself is hashes only; skip it so a hash is never read as words.
        if file.resolve() == DENYLIST.resolve() or not file.is_file():
            continue
        try:
            data = file.read_bytes()
        except OSError:
            print(f"{path}: could not be read for the personal denylist")
            status = 1
            continue
        # A NUL byte means binary, as `grep -I` decides in the shell script, which judges such
        # files by name. Any other file is text, whatever its encoding.
        if b"\0" in data:
            continue
        text = data.decode("utf-8", errors="replace")
        if file.suffix.lower() in {".md", ".mdx"} and {"docs", "specs"}.intersection(file.parts):
            for number in diagnostic_hits(text):
                print(f"{path}:{number}: use an anonymous form description or a placeholder posting ID")
                status = 1
        for number in hits(text, hashes):
            print(f"{path}:{number}: a word from the personal denylist (scripts/personal-denylist.sha256)")
            status = 1
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
