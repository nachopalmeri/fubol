#!/usr/bin/env bash
# Real human speech for independent evaluation. Nothing here is committed.
#   FLEURS (google/fleurs), CC BY 4.0: read FLoRes sentences, parallel across languages.
#   AMI Meeting Corpus, CC BY 4.0: real meetings with overlapping talk, human word times.
#   https://groups.inf.ed.ac.uk/ami/corpus/license.shtml
# Neither contains music.
#   bash tools/corpus-fetch.sh <new-or-empty-directory>
set -eu
dir="${1:?destination directory}"
mkdir -p "$dir/ami" "$dir/fleurs/en_us" "$dir/fleurs/es_419" "$dir/notes"
get() { [ -s "$2" ] || { curl -fsSL --retry 8 --retry-delay 20 --retry-all-errors --max-time 1500 -o "$2.part" "$1" && mv "$2.part" "$2"; }; }
ami=https://groups.inf.ed.ac.uk/ami
get "$ami/AMICorpusAnnotations/ami_public_manual_1.6.2.zip" "$dir/ami/annotations.zip"
for m in ES2002a ES2004a IS1009a TS3003a; do
  get "$ami/AMICorpusMirror/amicorpus/$m/audio/$m.Mix-Headset.wav" "$dir/ami/$m.headset.wav"
  [ "$m" = ES2002a ] || get "$ami/AMICorpusMirror/amicorpus/$m/audio/$m.Array1-01.wav" "$dir/ami/$m.far.wav"
done
hf=https://huggingface.co/datasets/google/fleurs/resolve/main/data
for l in en_us es_419; do
  get "$hf/$l/dev.tsv" "$dir/fleurs/$l/dev.tsv"
  get "$hf/$l/audio/dev.tar.gz" "$dir/fleurs/$l/dev.tar.gz"
  [ -d "$dir/fleurs/$l/dev" ] || tar --force-local -xzf "$dir/fleurs/$l/dev.tar.gz" -C "$dir/fleurs/$l"
done
[ -d "$dir/ami/words" ] || python -I -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); z.extractall(sys.argv[2], [n for n in z.namelist() if n.startswith("words/")])' "$dir/ami/annotations.zip" "$dir/ami"
(cd "$dir" && sha256sum ami/*.wav ami/annotations.zip fleurs/*/dev.tar.gz fleurs/*/dev.tsv > notes/SHA256SUMS)
echo "corpus ready in $dir"
