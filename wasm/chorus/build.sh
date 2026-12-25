#!/bin/sh
# 重新生成 src/lib/chorus/chorus.wasm；需要 rustup target add wasm32-unknown-unknown。
set -e
cd "$(dirname "$0")"
# 去掉产物里的本机路径；设置 RUSTFLAGS 会覆盖 .cargo/config.toml，所以这里一并带上 simd128。
export RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$(rustc --print sysroot)=/rust --remap-path-prefix=$PWD=/chorus"
cargo build --release --locked
install -m 644 target/wasm32-unknown-unknown/release/chorus.wasm ../../src/lib/chorus/chorus.wasm
ls -l ../../src/lib/chorus/chorus.wasm
