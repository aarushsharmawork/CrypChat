#!/bin/sh
# Run from any directory. Build products and tool caches stay out of the mirror.
set -eu
cd "$(dirname "$0")/.."
tools="$PWD/target/tools"
if [ -x "$tools/cargo/bin/cargo" ]; then
    export CARGO_HOME="$tools/cargo" RUSTUP_HOME="$tools/rustup"
    export PATH="$CARGO_HOME/bin:$tools/bin:$tools/wasm-bindgen-0.2.131-aarch64-apple-darwin:$PATH"
fi
# Rust panic locations can expose the builder's home directory even after strip.
# Cargo's encoded format keeps each path intact when a directory contains spaces.
case "${1:-}" in
    web|android)
        sep=$(printf '\037')
        flags=${CARGO_ENCODED_RUSTFLAGS:-}
        if [ -z "$flags" ] && [ -n "${RUSTFLAGS:-}" ]; then
            flags=$(printf '%s' "$RUSTFLAGS" | tr ' ' '\037')
        fi
        for mapping in "$HOME=/home/build" "$PWD=/project" \
            "${CARGO_HOME:-$HOME/.cargo}=/cargo" "${RUSTUP_HOME:-$HOME/.rustup}=/rustup"; do
            flags="${flags:+$flags$sep}--remap-path-prefix=$mapping"
        done
        export CARGO_ENCODED_RUSTFLAGS="$flags"
        ;;
esac
case "${1:-}" in
    web)
        cargo build --locked --release -p crypchat-relay
        cargo build --locked --release --target wasm32-unknown-unknown
        wasm-bindgen --target web --out-dir web/src/generated target/wasm32-unknown-unknown/release/crypchat_core.wasm
        npm --prefix web ci --ignore-scripts
        npm --prefix web run build
        ;;
    android)
        : "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
        : "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to the NDK root}"
        case "$(uname -s)" in
            Darwin) host=darwin-x86_64 ;;
            Linux) host=linux-x86_64 ;;
            *) echo "Use macOS or Linux to cross-compile the Android library." >&2; exit 1 ;;
        esac
        export PATH="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host/bin:$PATH"
        export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=aarch64-linux-android26-clang
        # NDK r27 needs explicit ELF alignment for 16 KiB Android devices.
        export CARGO_ENCODED_RUSTFLAGS="${CARGO_ENCODED_RUSTFLAGS}${sep}-Clink-arg=-Wl,-z,max-page-size=16384${sep}-Clink-arg=-Wl,-z,common-page-size=16384"
        cargo build --locked --release --target aarch64-linux-android
        "${GRADLE_BIN:-gradle}" -p android assembleDebug assembleDebugAndroidTest lintDebug
        ;;
    beta|release)
        sh scripts/build.sh web
        sh scripts/build.sh android
        "${GRADLE_BIN:-gradle}" -p android assembleBeta lintBeta
        if [ "$1" = release ]; then
            "${GRADLE_BIN:-gradle}" -p android assembleRelease bundleRelease lintRelease
        fi
        python3 scripts/check_release.py "$1"
        ;;
    check)
        cargo fmt --all --check
        cargo clippy --workspace --locked --all-targets -- -D warnings
        cargo test --workspace --locked
        node --test web/local-client.test.mjs hosting/hosted.test.mjs
        node web/interop.mjs
        npm --prefix web test
        ;;
    *) echo "Run sh scripts/build.sh web, android, beta, release or check." >&2; exit 2 ;;
esac
