"""Prepare a maintainer review inventory from build metadata. No uploads."""

import csv
import json
import os
from pathlib import Path
import re
import subprocess
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "target"
CACHE = Path(os.environ.get("GRADLE_USER_HOME", Path.home()/".gradle")) / "caches/modules-2/files-2.1"
MISSING = "REVIEW REQUIRED"


def rust_dependencies(target):
    raw = subprocess.check_output(["cargo", "metadata", "--locked", "--format-version", "1",
                                   "--filter-platform", target], cwd=ROOT)
    for package in json.loads(raw)["packages"]:
        if package["source"]:
            yield ("Cargo", package["name"], package["version"], package["license"] or MISSING)


def web_dependencies():
    packages = json.loads((ROOT / "web/package-lock.json").read_text())["packages"]
    for path, package in packages.items():
        if path and not package.get("dev"):
            yield ("npm", path.split("node_modules/")[-1], package["version"], package.get("license") or MISSING)


def maven_coordinates():
    raw = subprocess.check_output([os.environ.get("GRADLE_BIN", "gradle"), "-p", "android",
        "--offline", "--console=plain", "dependencies", "--configuration", "releaseRuntimeClasspath"],
        cwd=ROOT, text=True)
    seen = set()
    for line in raw.splitlines():
        if "--- " not in line or "(c)" in line:
            continue
        parts = line.split("--- ", 1)[1].split()
        group, artifact, *versions = parts[0].split(":")
        version = parts[parts.index("->")+1] if "->" in parts else versions[0]
        if "FAILED" in line or not all(re.fullmatch(r"[A-Za-z0-9_+.-]+", item)
                                       for item in (group, artifact, version)):
            raise SystemExit("Check Android resolution before reporting dependencies.")
        seen.add((group, artifact, version))
    if not seen:
        raise SystemExit("Android dependency report was empty.")
    return sorted(seen)


def declared_licenses(doc):
    labels = set()
    for node in doc.findall("./{*}licenses/{*}license/{*}name"):
        if node.text:
            labels.add(" ".join(node.text.split()))
    return labels


def android_dependencies():
    for group, artifact, version in maven_coordinates():
        local = CACHE / group / artifact / version
        poms = list(local.glob("*/*.pom"))
        candidate = TARGET / "license-poms" / group / artifact / (version + ".pom")
        if not poms and candidate.is_file():
            poms.append(candidate)
        labels = set()
        for pom in poms:
            doc = ElementTree.parse(pom).getroot()
            labels.update(declared_licenses(doc))
            parent = doc.find("./{*}parent")
            if not labels and parent is not None:
                parts = [parent.findtext("{*}" + key, "") for key in ("groupId", "artifactId", "version")]
                if all(re.fullmatch(r"[A-Za-z0-9_+.-]+", key) and ".." not in key for key in parts):
                    inherited = TARGET / "license-poms" / parts[0] / parts[1] / (parts[2] + ".pom")
                    if inherited.is_file():
                        labels.update(declared_licenses(ElementTree.parse(inherited).getroot()))
        yield ("Maven", group + ":" + artifact, version, " | ".join(sorted(labels)) or MISSING)


def main():
    rows = set(web_dependencies()) | set(android_dependencies())
    for triple in ("aarch64-linux-android", "wasm32-unknown-unknown"):
        rows.update(rust_dependencies(triple))
    path = TARGET / "dependency-licenses.csv"
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(["Ecosystem", "Dependency", "Version", "Declared license"])
        writer.writerows(sorted(rows))
    print(f"{len(rows)} package records, {sum(row[-1] == MISSING for row in rows)} without license metadata.")
    print("Review target/dependency-licenses.csv before distribution. Includes indirect dependencies.")


if __name__ == "__main__":
    main()
