"""Has a restore brought back a result that was already corrected? (closure addendum A02.5)

    python superseded_check.py expected.csv restored.csv

Both files hold `record_id,version` lines: `expected` from a source that is newer than the backup (the live database, or an export kept outside it),
`restored` from the restored copy. A record that is missing from the restore, or held at a lower version, would serve a superseded result again.
Exit 0 only when there is none.
"""

from __future__ import annotations

import sys
from collections.abc import Iterable
from pathlib import Path


def versions(lines: Iterable[str]) -> dict[str, int]:
    out: dict[str, int] = {}
    for line in lines:
        if line.strip():
            record, version = line.strip().rsplit(",", 1)
            out[record] = max(int(version), out.get(record, 0))
    return out


def revived(expected: dict[str, int], restored: dict[str, int]) -> list[str]:
    return [
        f"{record}: corrected to version {version}, restored at {restored.get(record, 'none')}"
        for record, version in sorted(expected.items())
        if restored.get(record, 0) < version
    ]


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: superseded_check.py expected.csv restored.csv", file=sys.stderr)
        return 2
    expected, restored = (
        versions(Path(path).read_text(encoding="utf-8").splitlines()) for path in argv
    )
    problems = revived(expected, restored)
    for problem in problems:
        print(problem)
    print(f"{len(expected)} corrected results checked, {len(problems)} revived")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
