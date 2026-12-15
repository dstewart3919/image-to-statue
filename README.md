# Image to PBR statue

Live: https://dstewart3919.github.io/image-to-statue/

Turns one picture into a relief solid. Open an image and the page cuts out the subject, estimates depth, builds a closed displaced mesh and writes the PBR maps a parallax shader would use: base colour, height (8 and 16-bit), normal (OpenGL), occlusion, roughness and metallic.
"Save model pack" gives one .zip with a textured GLB (metres), a printable STL (millimetres, flat back on Z = 0) and every map.

The model is the shape seen from one direction only. The side facing away from the camera is not reconstructed, and roughness and metallic are estimates from colour.

## How it works

1. **Cut-out.** The image's own transparency if it has any, otherwise a flood fill of a plain backdrop from the border, otherwise the pixels the depth map puts far away.
2. **Depth.** Depth Anything V2 Small runs in the browser through ONNX Runtime Web, in a Web Worker. Nothing is uploaded. Brightness can stand in for depth.
3. **Height.** Smoothed depth plus fine detail taken from brightness, with the silhouette rounded down to the base. This is the same height map a parallax material would use.
4. **Mesh.** A grid over the height map, with rim points slid onto the cut line. The displaced front, a flat or mirrored back and walls along the cut line make one closed solid.
5. **Maps.** Normal, occlusion, roughness and metallic come from the height and colour. Inside the GLB the normal map carries only detail finer than the mesh; `maps/normal.png` in the pack carries the whole relief.

## Layout

The page is served straight from the repository root with relative paths. Built files are committed, so deploying needs no build step.

| Path | What it is |
| --- | --- |
| `index.html` | The page and its styles, edited by hand |
| `app.js`, `depth-worker.js` | Bundles built from `src/` by `npm run build` |
| `ort-wasm.wasm` | ONNX Runtime Web 1.31.1's WebAssembly binary, copied by the build |
| `depth-model-1.txt`, `depth-model-2.txt` | The depth model as base64 text in two parts, written by `tools/pack_model.py` |
| `sample.png`, `sample-depth.json` | The sample robot (an original drawing) and its precomputed depth, written by `tools/make_sample.py` |
| `src/app.js` | Viewer, controls, build pipeline and saving (three.js 0.187.0) |
| `src/imaging.js` | Pure functions: cut-out, height, maps, mesh, STL, zip and 16-bit PNG writers |
| `src/depth-worker.js` | Loads and runs the depth model |
| `tools/` | Build, model packing, sample drawing and site sync scripts |
| `tests/` | `mesh.test.mjs` for geometry and file writers, `browser_test.py` for the whole page |

## Build and test

```
npm ci
npm run build          # app.js, depth-worker.js, ort-wasm.wasm
npm test               # watertight meshes, plate volume, STL, zip and PNG writers
npm run serve          # http://localhost:8765/

pip install playwright pillow numpy
python3 -m playwright install chromium
npm run test:browser   # sample, two uploads through the depth model, mirrored back, model pack
```

## Regenerating the model and sample files

```
python3 tools/pack_model.py              # downloads the pinned model and checks its sha256
pip install onnxruntime pillow numpy
python3 tools/make_sample.py             # redraws sample.png and recomputes sample-depth.json
```

Both scripts reproduce the committed files byte for byte. If you swap the model or upgrade onnxruntime-web, the scripts tell you which size constant in `src/depth-worker.js` to update.

## Deploying

The live page is served from the `image-to-statue/` folder of [dstewart3919.github.io](https://github.com/dstewart3919/dstewart3919.github.io), synced from this repository. After a change here:

```
tools/sync-site.sh ../dstewart3919.github.io
```

then commit in that repository as `Image to PBR statue: sync from image-to-statue@<short sha>`. The script copies only the files the page serves.

## Credits

- Depth Anything V2 Small, Apache-2.0. Weights from [onnx-community/depth-anything-v2-small](https://huggingface.co/onnx-community/depth-anything-v2-small), `onnx/model_quantized.onnx` at revision `4472b73`, sha256 `fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d`
- ONNX Runtime Web, MIT
- three.js, MIT
