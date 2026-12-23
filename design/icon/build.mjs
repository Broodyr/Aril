/**
 * Makes the wallet's icon, in every size and place it is used.
 *
 *   node design/icon/build.mjs [folder with rendered layers]
 *
 * Without a folder, Blender renders the layers first (about half a minute).
 * Set BLENDER and CHROMIUM if the programs are somewhere else. The browser
 * (Edge, Chrome or Chromium) only serves as the image editor.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const BLENDER =
  process.env.BLENDER ??
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe";
const CHROMIUM =
  process.env.CHROMIUM ??
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const here = fileURLToPath(new URL(".", import.meta.url));
const extension = join(here, "../../packages/extension");
const LAYERS = ["jelly", "gloss", "seed"];

/** How the seed sits in the jelly: `tint` and `gloss` are what lies over it. */
export const NORMAL = {
  scale: 1,
  x: 10,
  y: 2,
  tint: 0.24,
  gloss: 0.75,
  shadow: "0 10px 32px rgba(110, 0, 40, 0.65)",
};
/** For 16 and 24 pixels, where the seed would drown: bigger and clearer. */
export const SMALL = {
  scale: 1.22,
  x: 4,
  y: 14,
  tint: 0.05,
  gloss: 0.3,
  shadow: "0 0 40px rgba(90, 0, 32, 0.9)",
};

/** Runs in the browser. */
async function compose(layers, jobs) {
  const SIZE = 1024;
  const load = (src) =>
    new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
  const canvas = (size) => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    return c.getContext("2d", { willReadFrequently: true });
  };
  const [jelly, gloss, seed] = await Promise.all(layers.map(load));

  const picture = (look) => {
    const placed = canvas(SIZE);
    const place = (SIZE / 2) * (1 - look.scale);
    placed.setTransform(
      look.scale,
      0,
      0,
      look.scale,
      place + look.x,
      place + look.y,
    );
    placed.drawImage(seed, 0, 0);

    const over = (draw, opacity, blend, out) => {
      const layer = canvas(SIZE);
      draw(layer);
      layer.globalCompositeOperation = "destination-in";
      layer.drawImage(placed.canvas, 0, 0);
      out.globalAlpha = opacity;
      out.globalCompositeOperation = blend;
      out.drawImage(layer.canvas, 0, 0);
    };
    const out = canvas(SIZE);
    out.drawImage(jelly, 0, 0);
    out.globalCompositeOperation = "source-atop"; // no shadow beside the jelly
    out.filter = `drop-shadow(${look.shadow})`;
    out.drawImage(placed.canvas, 0, 0);
    out.filter = "none";
    over(
      (layer) => {
        const crimson = layer.createLinearGradient(350, -94, 674, 1118);
        crimson.addColorStop(0, "rgba(230, 30, 90, 0.35)");
        crimson.addColorStop(1, "rgb(255, 40, 100)");
        layer.fillStyle = crimson;
        layer.fillRect(0, 0, SIZE, SIZE);
      },
      look.tint,
      "source-over",
      out,
    );
    over((layer) => layer.drawImage(gloss, 0, 0), look.gloss, "screen", out);
    return out.getImageData(0, 0, SIZE, SIZE).data;
  };

  // Averages all the pixels under each new one, in linear light: a canvas
  // skips most of them when it shrinks an image this much.
  const linear = Array.from({ length: 256 }, (_, i) =>
    i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
  );
  const encode = (v) =>
    255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const shrink = (data, size) => {
    const [left, top, side] = [32, 60, 936]; // the jelly, without the margins
    const step = side / size;
    const out = canvas(size);
    const result = out.createImageData(size, size);
    const spans = (from, start) => {
      const list = [];
      const a = start + from * step;
      for (let p = Math.floor(a); p < a + step; p++)
        list.push([p, Math.min(p + 1, a + step) - Math.max(p, a)]);
      return list;
    };
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const sum = [0, 0, 0, 0];
        for (const [py, wy] of spans(y, top))
          for (const [px, wx] of spans(x, left)) {
            const i = (py * SIZE + px) * 4;
            const alpha = (data[i + 3] / 255) * wx * wy;
            for (let c = 0; c < 3; c++) sum[c] += linear[data[i + c]] * alpha;
            sum[3] += alpha;
          }
        const at = (y * size + x) * 4;
        for (let c = 0; c < 3 && sum[3]; c++)
          result.data[at + c] = encode(sum[c] / sum[3]);
        result.data[at + 3] = (255 * sum[3]) / (step * step);
      }
    out.putImageData(result, 0, 0);
    return out.canvas;
  };

  const pictures = new Map();
  return jobs.map(({ look, size, type }) => {
    const key = JSON.stringify(look);
    if (!pictures.has(key)) pictures.set(key, picture(look));
    return shrink(pictures.get(key), size).toDataURL(type, 0.9);
  });
}

/** The icon as data URLs, one for each `{ look, size, type }`. */
export async function draw(layerFolder, jobs) {
  const work = await mkdtemp(join(tmpdir(), "wallet-icon-"));
  try {
    const layers = await Promise.all(
      LAYERS.map(async (name) => {
        const png = await readFile(join(layerFolder, `${name}.png`));
        return `data:image/png;base64,${png.toString("base64")}`;
      }),
    );
    const page = join(work, "page.html");
    await writeFile(
      page,
      `<!doctype html><pre></pre><script>(${compose})(${JSON.stringify(layers)}, ${JSON.stringify(jobs)})
        .then(r => JSON.stringify(r), e => 'failed: ' + e)
        .then(t => { document.body.innerHTML = '<pre>' + t + '</pre>'; });</script>`,
    );
    const { stdout } = await run(
      CHROMIUM,
      [
        "--headless",
        "--disable-gpu",
        `--user-data-dir=${join(work, "profile")}`,
        "--virtual-time-budget=60000",
        "--dump-dom",
        `file:///${page.replaceAll("\\", "/")}`,
      ],
      { maxBuffer: 2 ** 28 },
    );
    const text = stdout.match(/<pre>(.*?)<\/pre>/s)?.[1];
    if (!text?.startsWith("["))
      throw new Error(text || "The page drew nothing");
    return JSON.parse(text);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 10 });
  }
}

const bytes = (url) => Buffer.from(url.split(",")[1], "base64");

/** An .ico file that holds PNG images. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(({ png }) => png)]);
}

async function main(layerFolder) {
  let rendered;
  if (!layerFolder) {
    layerFolder = rendered = await mkdtemp(join(tmpdir(), "wallet-icon-"));
    const script = join(here, "scene.py");
    await Promise.all(
      LAYERS.map((name) =>
        run(BLENDER, [
          ...["-b", "--factory-startup", "--python-exit-code", "1"],
          ...["-P", script, "--", name, join(rendered, `${name}.png`)],
        ]),
      ),
    );
  }
  const sizes = [16, 24, 32, 48, 64, 192, 936];
  const urls = await draw(layerFolder, [
    ...sizes.map((size) => ({
      look: size < 32 ? SMALL : NORMAL,
      size,
      type: "image/png",
    })),
    { look: NORMAL, size: 96, type: "image/webp" },
  ]);
  const png = Object.fromEntries(sizes.map((s, i) => [s, bytes(urls[i])]));

  const assets = join(extension, "public/assets/img/icons");
  for (const size of [16, 32, 64, 192])
    await writeFile(join(assets, `icon${size}.png`), png[size]);
  await writeFile(
    join(extension, "public/favicon.ico"),
    ico([16, 24, 32, 48, 64].map((size) => ({ size, png: png[size] }))),
  );
  await writeFile(join(here, "icon.png"), png[936]);
  await writeFile(
    join(extension, "src/libs/wallet-icon.ts"),
    `/** The icon websites show for the wallet. Made by design/icon/build.mjs. */
export const WALLET_ICON =
  '${urls.at(-1)}' as const;
`,
  );
  if (rendered) await rm(rendered, { recursive: true, force: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await main(process.argv[2]);
