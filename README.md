# Image to PBR statue

Live: https://dstewart3919.github.io/image-to-statue/

Turns one picture into a relief solid. Open an image and the page cuts out the subject, estimates depth, builds a closed displaced mesh and writes the PBR maps a parallax shader would use: base colour, height (8 and 16-bit), normal (OpenGL), occlusion, roughness and metallic.
"Save model pack" gives one .zip with a textured GLB (metres), a printable STL (millimetres, flat back on Z = 0) and every map.

The model is the shape seen from one direction only. The side facing away from the camera is not reconstructed, and roughness and metallic are estimates from colour.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page and its styles |
| `app.js` | Bundled viewer and pipeline (three.js r187 inside) |
| `depth-worker.js` | Bundled Web Worker that runs the depth model (ONNX Runtime Web 1.31.1 inside) |
| `ort-wasm.wasm` | ONNX Runtime Web's WebAssembly binary, unchanged |
| `depth-model-1.txt`, `depth-model-2.txt` | Depth Anything V2 Small, 8-bit quantised ONNX, as base64 text in two parts |
| `sample.png`, `sample-depth.json` | The sample robot drawing and its precomputed depth |
| `src/` | Unbundled source: `app.js`, `imaging.js` (height, maps, mesh, STL, zip), `depth-worker.js` |

All paths are relative. The depth model (about 45 MB with its runtime) is only fetched when someone opens their own image with AI depth selected.

## Rebuild

```
npm i three onnxruntime-web esbuild
npx esbuild src/app.js --bundle --format=esm --minify --target=es2020 --outfile=app.js
npx esbuild src/depth-worker.js --bundle --format=esm --minify --target=es2020 --outfile=depth-worker.js
```

## Credits

- Depth Anything V2 Small, Apache-2.0: weights from `onnx-community/depth-anything-v2-small` (`onnx/model_quantized.onnx`, sha256 `fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d`)
- ONNX Runtime Web, MIT
- three.js, MIT
