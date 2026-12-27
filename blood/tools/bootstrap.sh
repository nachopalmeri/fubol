#!/usr/bin/env bash
# Ubuntu 26.04 x86_64 with libLLVM21 and signed Ubuntu apt indices.
# Download archives into a private project folder. No package installation.
set -eu
base="${FUBOL_SDK:-$HOME/fubol-blood25}"
mkdir -p "$base/sdk" "$base/tools"
cd "$base"
file=blood-0.0.25-linux-x86_64.tar.gz
curl -fsSL "https://github.com/anomalyco/blood/releases/download/v0.0.25/$file" -o "$file"
echo "0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84  $file" | sha256sum -c -
tar -xzf "$file" -C sdk
apt-get --print-uris download clang-21 libclang-cpp21 libclang-common-21-dev lld-21 > apt.list
while read -r url file size digest; do
  url=$(echo "$url" | tr -d "'")
  curl -sSfL --max-time 60 "${url/http:/https:}" -o "$file"
  echo "${digest#SHA512:}  $file" | sha512sum -c -
  dpkg-deb -x "$file" tools
done <apt.list
export LD_LIBRARY_PATH=$PWD/tools/usr/lib/x86_64-linux-gnu
tools/usr/bin/clang-21 --version
tools/usr/bin/wasm-ld-21 --version
sdk/blood --version
