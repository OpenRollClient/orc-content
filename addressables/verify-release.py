"""Check the published ZIP against a clean release-check output without extracting it."""

import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def require(condition, reason):
    if not condition:
        raise SystemExit("FAIL: " + reason)


def verify(archive, build):
    release = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))["entryRelease"]
    attribution = json.loads((ROOT / "editions/5.1/spells.json").read_text(encoding="utf-8"))["attribution"]
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    require(digest == release["sha256"], "ZIP digest differs from manifest")
    expected = {p.relative_to(build).as_posix(): p for p in build.rglob("*") if p.is_file()}
    with zipfile.ZipFile(archive) as bundle:
        require(sorted(bundle.namelist()) == sorted([*expected, "NOTICE.txt"]), "unexpected, missing or duplicate ZIP member")
        notice = bundle.read("NOTICE.txt").decode("utf-8")
        require(attribution in notice and release["version"] in notice, "notice is incomplete")
        for name, path in expected.items():
            require(bundle.read(name) == path.read_bytes(), "download differs from build at " + name)
        catalogue = release["catalogue"]
        records = json.loads(bundle.read(catalogue))["entries"]
        require(sorted(row["slug"] for row in records) == sorted(release["entries"]), "release inventory mismatch")
        require(set(expected) == {catalogue, *(row["path"] for row in records)}, "unlisted payload")
        for row in records:
            require(hashlib.sha256(bundle.read(row["path"])).hexdigest() == row["sha256"], "incorrect payload digest")
    print(f"Verified {release['version']} | {len(records)} spells | SHA-256 {digest}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 addressables/verify-release.py DOWNLOADED_ZIP CLEAN_BUILD_DIRECTORY")
    verify(Path(sys.argv[1]), Path(sys.argv[2]))
