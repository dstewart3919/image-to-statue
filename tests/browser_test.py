"""End-to-end check of the page in headless Chromium. Run with: npm run test:browser

Serves the repository root on a local port, then checks that
- the sample builds a watertight mesh from its own transparency,
- a photo with a busy background runs through the in-browser depth model and is cut out by depth,
- a picture on a plain backdrop is cut out by colour,
- the mirrored back stays watertight,
- "Save model pack" gives a zip with a textured GLB, an STL and every map,
- the page logs no errors.

Needs: pip install playwright pillow numpy && python3 -m playwright install chromium
Screenshots go to tests/out/.
"""
import asyncio
import functools
import http.server
import io
import json
import struct
import tempfile
import threading
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(__file__).resolve().parent / "out"
CHROMIUM_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
STATE = """(() => { const r = window.__relief; return {
  open: r.I.openEdges(r.S.mesh), stats: r.S.mesh.stats, cut: r.S.cutUsed, ai: r.S.ai,
  note: document.getElementById('aiNote').textContent } })()"""
SETTLED = "window.__relief && window.__relief.S.mesh && !document.getElementById('status').textContent"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def test_images(folder):
    """A photo-like JPEG (busy gradient backdrop, no transparency) and a PNG on a plain backdrop."""
    robot = Image.open(ROOT / "sample.png").convert("RGBA")
    w, h = robot.size
    yy, xx = np.mgrid[0:h, 0:w]
    busy = np.dstack([60 + 80 * yy / h + 20 * np.sin(xx / 37), 90 + 60 * xx / w, 120 + 50 * yy / h])
    busy = busy + np.random.default_rng(1).normal(0, 6, (h, w, 3))
    busy = Image.fromarray(np.clip(busy, 0, 255).astype(np.uint8)).convert("RGBA")
    photo, plain = folder / "test_photo.jpg", folder / "test_plain.png"
    Image.alpha_composite(busy, robot).convert("RGB").save(photo, quality=90)
    Image.alpha_composite(Image.new("RGBA", robot.size, (240, 240, 236, 255)), robot).convert("RGB").save(plain)
    return [(photo, "depth"), (plain, "backdrop")]


def check_pack(path):
    z = zipfile.ZipFile(path)
    assert z.testzip() is None, "zip entries are intact"
    names = set(z.namelist())
    maps = {f"maps/{m}.png" for m in ("basecolor", "height", "height16", "normal", "ao", "roughness", "metallic", "orm", "mask")}
    assert maps <= names, f"missing maps: {maps - names}"
    assert "README.txt" in names
    glb = z.read(next(n for n in names if n.endswith(".glb")))
    assert glb[:4] == b"glTF"
    gltf = json.loads(glb[20:20 + struct.unpack("<I", glb[12:16])[0]])
    pbr = next(m for m in gltf["materials"] if m["name"] == "relief_pbr")
    for k in ("baseColorTexture", "metallicRoughnessTexture"):
        assert k in pbr["pbrMetallicRoughness"], k
    assert "normalTexture" in pbr and "occlusionTexture" in pbr
    stl = z.read(next(n for n in names if n.endswith(".stl")))
    tris = struct.unpack("<I", stl[80:84])[0]
    assert len(stl) == 84 + 50 * tris
    assert Image.open(io.BytesIO(z.read("maps/height16.png"))).mode.startswith("I;16")
    return len(names), tris


async def main():
    OUT.mkdir(exist_ok=True)
    server = serve()
    url = f"http://127.0.0.1:{server.server_address[1]}/index.html"
    errors = []
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        async with async_playwright() as p:
            browser = await p.chromium.launch(args=CHROMIUM_ARGS)
            page = await browser.new_page(viewport={"width": 1280, "height": 860}, accept_downloads=True)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

            await page.goto(url)
            await page.wait_for_function(SETTLED, timeout=60000)
            s = await page.evaluate(STATE)
            assert s["open"] == 0 and s["cut"] == "alpha", s
            print(f"ok  sample: {s['stats']['triangles']} triangles, watertight, cut by transparency")

            for image, expected_cut in test_images(tmp):
                token = await page.evaluate("window.__relief.S.token")
                await page.set_input_files("#file", str(image))
                await page.wait_for_function(f"window.__relief.S.token > {token}", timeout=20000)
                await page.wait_for_function("['ready', 'failed'].includes(window.__relief.S.ai)", timeout=180000)
                await page.wait_for_function(SETTLED, timeout=60000)
                s = await page.evaluate(STATE)
                assert s["ai"] == "ready", f"AI depth did not run: {s['note']}"
                assert s["open"] == 0 and s["cut"] == expected_cut, s
                await page.wait_for_timeout(1300)  # let the reveal animation finish before the screenshot
                await page.locator("#stage").screenshot(path=str(OUT / f"{image.stem}.png"))
                print(f"ok  {image.name}: AI depth ran, cut by {expected_cut}, {s['stats']['triangles']} triangles, watertight")

            await page.locator("label:has(#backMirror)").click()
            await page.wait_for_function("window.__relief.S.mesh.stats.size[2] > 20 && !document.getElementById('status').textContent", timeout=60000)
            s = await page.evaluate(STATE)
            assert s["open"] == 0, s
            print(f"ok  mirrored back: {s['stats']['size'][2]:.1f} mm thick, watertight")
            await page.locator("label:has(#backFlat)").click()
            await page.wait_for_function("window.__relief.S.mesh.stats.size[2] < 20 && !document.getElementById('status').textContent", timeout=60000)

            async with page.expect_download(timeout=120000) as download:
                await page.click("#savePack")
            pack = tmp / (await download.value).suggested_filename
            await (await download.value).save_as(pack)
            count, tris = check_pack(pack)
            print(f"ok  model pack: {count} files, STL with {tris} triangles, textured GLB")
            await browser.close()
    server.shutdown()
    assert not errors, f"page errors: {errors}"
    print("ok  no page errors")


if __name__ == "__main__":
    asyncio.run(main())
