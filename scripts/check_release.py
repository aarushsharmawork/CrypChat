"""Check local beta and optional unsigned release packages. Never publish or sign."""

import argparse
import json
from hashlib import sha256
import os
from pathlib import Path
import re
import struct
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "android/build/outputs"
NOTICE = ROOT / "web/public/privacy.txt"
PAGE = 16384
SENSITIVE = re.compile(
    rb"/Users/|BEGIN (?:RSA |EC )?PRIVATE KEY|gh[pousr]_[a-zA-Z0-9]{20}|AKIA[A-Z0-9]{16}|"
    rb"crypchat-login-v[12]\.[a-zA-Z0-9_-]{43}|crypchat-login-v[345]\.[a-f0-9]{64}\.|"
    rb"crypchat-login-1\.0\.[a-f0-9]{64}\.|crypchat-chats-(?:v[234]|(?:code-)?1\.0)\.[a-zA-Z0-9_-]{64}"
)


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def check_elf(data, name):
    # Little-endian ELF64, EM_AARCH64. Inspect each PT_LOAD, including dependencies.
    require(data[:6] == b"\x7fELF\x02\x01" and data[18:20] == b"\xb7\x00", name)
    offset = struct.unpack_from("<Q", data, 32)[0]
    size, count = struct.unpack_from("<HH", data, 54)
    require(size == 56 and offset + count * size <= len(data), name)
    loads = 0
    for i in range(count):
        kind, _, start, addr, _, _, _, align = struct.unpack_from("<II6Q", data, offset + i * size)
        if kind == 1:
            require(align >= PAGE and (addr - start) % PAGE == 0, f"16 KB alignment failed in {name}")
            loads += 1
    require(loads, f"No loadable segments in {name}")


def check_archive(path, prefix=""):
    with ZipFile(path) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)), f"Duplicate entries in {path.name}")
        require(prefix + "lib/arm64-v8a/libcrypchat_core.so" in names, "Missing native core")
        require(archive.read(prefix + "assets/privacy.txt") == NOTICE.read_bytes(), "Privacy notice mismatch")
        for name in names:
            data = archive.read(name)
            require(not name.endswith((".key", ".vault", ".ccbackup", ".jks", ".pem"))
                    and not SENSITIVE.search(data), f"Review packaged file {name}")
            if name.endswith(".so"):
                check_elf(data, name)


def check_apk(sdk, variant):
    beta = variant == "beta"
    path = OUTPUT / "apk" / variant / ("CrypChat-beta.apk" if beta else "CrypChat-release-unsigned.apk")
    check_archive(path)
    subprocess.run([sdk / "zipalign", "-c", "-P", "16", "4", path], check=True)
    if beta:
        subprocess.run([sdk / "apksigner", "verify", path], check=True)
    manifest = subprocess.check_output([sdk / "aapt", "dump", "xmltree", path, "AndroidManifest.xml"], text=True)
    require("android:debuggable" not in manifest, "Debug flag in candidate")
    for flag in ("allowBackup", "fullBackupContent", "usesCleartextTraffic"):
        require(re.search(r"android:" + flag + r".*0x0$", manifest, re.M), f"Check {flag}")
    require("android:dataExtractionRules" in manifest, "Backup rules missing")
    require("android.permission.HIDE_OVERLAY_WINDOWS" in manifest, "Overlay protection permission missing")
    require("android.permission.BIND_NFC_SERVICE" in manifest and "android.permission.CAMERA" in manifest, "Check pairing permissions")
    info = subprocess.check_output([sdk / "aapt2", "dump", "badging", path], text=True)
    for feature in ("camera", "nfc", "nfc.hce"):
        require(f"uses-feature-not-required: name='android.hardware.{feature}'" in info, "Pairing hardware must be optional")
    package = "chat.cryp.app.beta.v1" if beta else "chat.cryp.app"
    require("versionName='1.0'" in info and "versionCode='2'" in info, "Check 1.0 version")
    require(f"package: name='{package}'" in info, "Unexpected application ID")
    if beta:
        require("application-label:'CrypChat 1.0'" in info, "Check beta label")
    print(f"Verified {variant} APK including 16 KB alignment and privacy settings")
    return path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("variant", choices=["beta", "release"])
    args = parser.parse_args()
    sdk = Path(os.environ["ANDROID_HOME"]) / "build-tools/36.0.0"
    dist = ROOT / "web/dist"
    require((dist / "privacy.txt").read_bytes() == NOTICE.read_bytes(), "Web privacy notice mismatch")
    require((dist / "index.html").is_file() and list((dist / "assets").glob("*.wasm")), "Missing web app")
    for item in dist.rglob("*"):
        require(not item.is_symlink(), "Unexpected symlink in web build")
        if item.is_file():
            name = item.relative_to(dist).as_posix()
            require(name in {"index.html", "privacy.txt"} or
                    re.fullmatch(r"assets/[\w.-]+\.(?:js|css|wasm)", name), f"Unexpected web file {name}")
            require(not SENSITIVE.search(item.read_bytes()), f"Review web file {name}")
    apk = check_apk(sdk, "beta")
    if args.variant == "release":
        check_apk(sdk, "release")
        check_archive(OUTPUT / "bundle/release/CrypChat-release.aab", "base/")
        print("Unsigned bundle contents checked. Store signing and validation are separate.")
    # Only the APK, guide, notice and checksum belong in the private handoff.
    out = ROOT / "target/beta"
    out.mkdir(exist_ok=True)
    require(not out.is_symlink(), "Unexpected beta folder symlink")
    checksum = sha256(apk.read_bytes()).hexdigest() + "  " + apk.name + "\n"
    with ZipFile(out / "CrypChat-private-beta.zip", "w") as kit:
        kit.write(apk, apk.name)
        kit.write(ROOT / "BETA.md", "BETA.md")
        kit.write(NOTICE, "privacy.txt")
        kit.writestr("SHA256SUMS", checksum)
    # The archive digest must reach the tester independently of the relay.
    web = out / "CrypChat-local-web.zip"
    manifest = {}
    with ZipFile(web, "w") as kit:
        kit.write(ROOT / "web/local-client.mjs", "local-client.mjs")
        kit.write(ROOT / "BETA.md", "BETA.md")
        for item in sorted(dist.rglob("*")):
            if item.is_file():
                name = item.relative_to(dist).as_posix()
                data = item.read_bytes()
                manifest[name] = sha256(data).hexdigest()
                kit.writestr("dist/" + name, data)
        kit.writestr("manifest.json", json.dumps(manifest, sort_keys=True))
    (out / "SHA256SUMS").write_text(checksum + sha256(web.read_bytes()).hexdigest() + "  " + web.name + "\n")
    print("Private test kits ready in target/beta")


if __name__ == "__main__":
    main()
