#!/usr/bin/env bash
# Builds the speech recognizer and fetches its model (78 MB). Bloodstream (MIT,
# Copyright (c) 2026 the Bloodstream authors) is taken at a fixed commit.
#   wsl -d Ubuntu -- bash blood/tools/listen-build.sh
set -eu
cd "$(dirname "$0")/.."
here="$PWD"
FB="${FUBOL_SDK:-$HOME/fubol-blood25}"
export LD_LIBRARY_PATH="$FB/tools/usr/lib/x86_64-linux-gnu"
export BLOOD_CC="$FB/tools/usr/bin/clang-21" XDG_CACHE_HOME="$FB/cache"
# A native program needs the C runtime's link files. They are unpacked from the
# signed Ubuntu packages into a private folder; nothing is installed.
root="$FB/sysroot"
if [ ! -e "$root/done" ]; then
  gcc=$(apt-cache depends libgcc-s1 | sed -n 's/.*Depends: gcc-\([0-9]*\)-base.*/\1/p' | head -1)
  mkdir -p "$root/debs"; cd "$root/debs"
  apt-get download libc6 libc6-dev libgcc-s1 "libgcc-$gcc-dev"
  for deb in *.deb; do dpkg-deb -x "$deb" "$root"; done
  [ -e "$root/lib" ] || ln -s usr/lib "$root/lib"
  [ -e "$root/lib64" ] || ln -s usr/lib64 "$root/lib64"
  touch "$root/done"; cd "$here"
fi
printf '#!/bin/sh\nexec "%s" --sysroot="%s" -fuse-ld="%s" "$@"\n' "$FB/tools/usr/bin/clang-21" "$root" "$FB/tools/usr/bin/ld.lld-21" > "$root/cc"
chmod +x "$root/cc"
export BLOOD_CC="$root/cc"
rev=7150fdb189ae9da76f8ecd0abd12a87bb2caec0e
src="$FB/bloodstream"
[ -d "$src/.git" ] || git clone -q https://github.com/erik-kroon/bloodstream.git "$src"
git -C "$src" cat-file -e "$rev" 2>/dev/null || git -C "$src" fetch -q origin "$rev"
work="$FB/listen"
rm -rf "$work"; mkdir -p "$work/listen" "$FB/models"
git -C "$src" archive "$rev" media words LICENSE | tar -x -C "$work"
cp listen/*.blood "$work/listen/"
printf 'Workspace {\n    members: ["media", "words", "listen"]\n    toolchain: "0.0.25"\n}\n' > "$work/workspace.blood"
cp "$work/LICENSE" listen/LICENSE.bloodstream
cd "$work"
"$FB/sdk/blood" pkg lock
"$FB/sdk/blood" build fubol.listen.main --opt 3 -o "$FB/fubol-listen"
model="$FB/models/ggml-tiny.bin"
# The file only gets its name once its hash is right.
sum=be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21
if [ ! -s "$model" ]; then
  curl -fsSL -o "$model.part" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin
  echo "$sum  $model.part" | sha256sum -c -
  mv "$model.part" "$model"
fi
echo "$sum  $model" | sha256sum -c -
echo "ready: $FB/fubol-listen"
