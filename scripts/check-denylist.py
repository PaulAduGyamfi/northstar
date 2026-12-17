#!/usr/bin/env python3
"""Fail on words from Paul's real life (past employers, side projects) in a public repo (NS-472).

The denylist holds SHA-256 hashes, never the words, so the list itself republishes nothing.
Each file is read as text, lowercased and split into words (runs of letters and digits). Every
word and every run of up to MAX_WORDS words, joined by single spaces, is hashed and compared.
A match prints the file and line only, never the word. Called by check-personal-data.sh.
"""

import hashlib
import re
import sys
from pathlib import Path

# The longest denylisted phrase, in words. A longer phrase needs this raised.
MAX_WORDS = 3
DENYLIST = Path(__file__).with_name("personal-denylist.sha256")
WORD = re.compile(r"[a-z0-9]+")


def load_hashes() -> set[str]:
    # A missing or empty list must fail loudly: an absent list would pass every file.
    hashes = set()
    for raw in DENYLIST.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if not re.fullmatch(r"[0-9a-f]{64}", line):
            sys.exit(f"{DENYLIST.name}: not a SHA-256 hash: {line[:20]}")
        hashes.add(line)
    if not hashes:
        sys.exit(f"{DENYLIST.name}: the denylist is empty")
    return hashes


def hits(text: str, hashes: set[str]) -> list[int]:
    # Lines whose words (or a phrase starting on them) hash to a listed entry. A phrase may run
    # across a line break, so words are taken from the whole file with their line numbers.
    words: list[tuple[str, int]] = []
    for number, line in enumerate(text.lower().splitlines(), start=1):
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
    return sorted(set(found))


def main(paths: list[str]) -> int:
    hashes = load_hashes()
    status = 0
    for path in paths:
        file = Path(path)
        # The list itself is hashes only; skip it so a hash is never read as words.
        if file.resolve() == DENYLIST.resolve() or not file.is_file():
            continue
        try:
            text = file.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue  # binary or unreadable: the shell script checks such files by name
        for number in hits(text, hashes):
            print(f"{path}:{number}: a word from the personal denylist (scripts/personal-denylist.sha256)")
            status = 1
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
