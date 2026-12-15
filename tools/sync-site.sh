#!/bin/sh
# Copy the served page files into the image-to-statue/ folder of a dstewart3919.github.io clone.
# Usage: tools/sync-site.sh ../dstewart3919.github.io
set -eu
site=${1:?Give the path to your dstewart3919.github.io clone}
root=$(cd "$(dirname "$0")/.." && pwd)
dest="$site/image-to-statue"
mkdir -p "$dest"
for f in .nojekyll index.html app.js depth-worker.js ort-wasm.wasm depth-model-1.txt depth-model-2.txt sample.png sample-depth.json; do
  cp "$root/$f" "$dest/$f"
done
echo "Copied into $dest:"
ls -A "$dest"
echo "Commit there as: Image to PBR statue: sync from image-to-statue@$(git -C "$root" rev-parse --short HEAD)"
