"""Write Depth Anything V2 Small (8-bit ONNX) as the two base64 text parts the page loads.

The weights ship as depth-model-1.txt and depth-model-2.txt because the host this app
was first published on only served text. The worker decodes them as they stream in.

    python3 tools/pack_model.py              # download the pinned file from Hugging Face
    python3 tools/pack_model.py model.onnx   # or use a copy you already have
"""
import base64
import hashlib
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REVISION = "4472b7362082ad9968fee890ca0f1e5aca36b93d"
URL = f"https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/{REVISION}/onnx/model_quantized.onnx"
SHA256 = "fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d"


def main():
    if len(sys.argv) > 1:
        raw = Path(sys.argv[1]).read_bytes()
    else:
        print("Downloading", URL)
        with urllib.request.urlopen(URL) as r:
            raw = r.read()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != SHA256:
        sys.exit(f"sha256 is {digest}, expected {SHA256}. This is not the model the app was built and tested with.")

    cut = (len(raw) // 2) // 3 * 3  # a multiple of 3, so part 1 has no padding and the parts join cleanly
    part1, part2 = base64.b64encode(raw[:cut]), base64.b64encode(raw[cut:])
    (ROOT / "depth-model-1.txt").write_bytes(part1)
    (ROOT / "depth-model-2.txt").write_bytes(part2)

    worker = (ROOT / "src" / "depth-worker.js").read_text()
    for name, value in (("MODEL_BYTES", len(raw)), ("MODEL_CHARS", len(part1) + len(part2))):
        m = re.search(name + r" = (\d+)", worker)
        if not m or int(m.group(1)) != value:
            sys.exit(f"Set {name} = {value} in src/depth-worker.js, then run npm run build.")
    print(f"Wrote depth-model-1.txt ({len(part1)} chars) and depth-model-2.txt ({len(part2)} chars) from {len(raw)} bytes.")


if __name__ == "__main__":
    main()
