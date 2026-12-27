#!/usr/bin/env bash
# The second development/holdout corpus (corpus/manifest.json). Nothing downloaded is committed.
#   bash tools/corpus2-fetch.sh <directory>
set -eu
dir="${1:?destination directory}"
mkdir -p "$dir/ami" "$dir/fleurs/en_us" "$dir/fleurs/es_419" "$dir/notes"
get() { [ -s "$2" ] || { curl -fsSL --retry 8 --retry-delay 20 --retry-all-errors --max-time 1500 -o "$2.part" "$1" && mv "$2.part" "$2"; }; }
ami=https://groups.inf.ed.ac.uk/ami
get "$ami/AMICorpusAnnotations/ami_public_manual_1.6.2.zip" "$dir/ami/annotations.zip"
for m in ES2008a IS1001a ES2009a IS1003a TS3005a; do
  get "$ami/AMICorpusMirror/amicorpus/$m/audio/$m.Mix-Headset.wav" "$dir/ami/$m.headset.wav"
done
hf=https://huggingface.co/datasets/google/fleurs/resolve/main/data
for l in en_us es_419; do
  get "$hf/$l/test.tsv" "$dir/fleurs/$l/test.tsv"
  get "$hf/$l/audio/test.tar.gz" "$dir/fleurs/$l/test.tar.gz"
  [ -d "$dir/fleurs/$l/test" ] || tar --force-local -xzf "$dir/fleurs/$l/test.tar.gz" -C "$dir/fleurs/$l"
done
[ -d "$dir/ami/words" ] || python -I -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); z.extractall(sys.argv[2], [n for n in z.namelist() if n.startswith("words/")])' "$dir/ami/annotations.zip" "$dir/ami"
(cd "$dir" && sha256sum ami/*.wav ami/annotations.zip fleurs/*/test.tar.gz fleurs/*/test.tsv > notes/SHA256SUMS)
echo "corpus ready in $dir"
