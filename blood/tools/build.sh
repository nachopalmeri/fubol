#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
export FB="${FUBOL_SDK:-$HOME/fubol-blood25}"
export LD_LIBRARY_PATH="$FB/tools/usr/lib/x86_64-linux-gnu"
export BLOOD_CC="$FB/tools/usr/bin/clang-21" BLOOD_WASM_LD="$FB/tools/usr/bin/wasm-ld-21"
export XDG_CACHE_HOME="$FB/cache"
export BLOOD_CPU=-mno-simd128
b="$FB/sdk/blood"
"$b" --version | grep -F 'blood 0.0.25 '
here="$PWD"
mkdir -p "$FB/core"
cp core/*.blood "$FB/core/"
cd "$FB/core"
"$b" test --engine vm
if [ "${1:-}" = check ]; then
  "$b" check
  "$b" lint
fi
"$b" build dispatch --target wasm32-unknown-unknown --emit cdylib --opt s -o fubol.wasm
cp fubol.wasm "$here/public/fubol.wasm"
