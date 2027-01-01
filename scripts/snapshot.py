"""Copy only documented project files into the local public snapshot."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "github upload"
STATE = ROOT / "logs/snapshot.json"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare without writing")
    args = parser.parse_args()
    guide = (ROOT / "FILE_GUIDE.md").read_text()
    entries = re.findall(r"^\| \[[^\]]+\]\(([^)]+)\) \|", guide, re.M)
    if not entries or len(set(entries)) != len(entries):
        raise SystemExit("Check the inventory for missing or duplicate paths.")
    if OUTPUT.is_symlink() or not OUTPUT.is_dir():
        raise SystemExit("Create a normal github upload directory first.")
    existing = {str(p.relative_to(OUTPUT)) for p in OUTPUT.rglob("*") if p.is_file()}
    extra = existing - set(entries) - {".DS_Store"}
    if extra:
        raise SystemExit(f"Review unexpected release files before continuing: {sorted(extra)}")
    history = json.loads(STATE.read_text()) if STATE.exists() else {}
    current = {}
    changes = []
    for name in entries:
        source, destination = ROOT / name, OUTPUT / name
        if (not re.fullmatch(r"[A-Za-z0-9_.@/-]+", name)
                or ".." in Path(name).parts or name.startswith(("/", ".git/"))
                or source.resolve() != source or destination.resolve() != destination
                or not source.is_file()):
            raise SystemExit(f"Review missing or unsafe inventory entry: {name}")
        ignored = subprocess.run(["git", "check-ignore", "--no-index", "-q", "--", name], cwd=ROOT)
        if ignored.returncode != 1:
            raise SystemExit(f"Check Git ignore rules for {name} before copying.")
        current[name] = digest(source)
        previous = digest(destination) if destination.exists() else None
        if previous != current[name]:
            if previous and previous != history.get(name):
                raise SystemExit(f"Review independent changes to github upload/{name}.")
            changes.append(name)
    if args.check and changes:
        raise SystemExit(f"Snapshot needs updates: {changes}")
    if not args.check:
        for name in changes:
            output = OUTPUT / name
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_bytes((ROOT / name).read_bytes())
        STATE.parent.mkdir(exist_ok=True)
        STATE.write_text(json.dumps(current, indent=2))
    for name, expected in current.items():
        if digest(OUTPUT / name) != expected:
            raise SystemExit(f"Snapshot comparison failed for {name}")
    print(f"{len(entries)} documented files verified, {len(changes)} updated.")


if __name__ == "__main__":
    main()
