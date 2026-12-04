// Draws docs/media/debugging.ts with its camera, which `charade render` has no way to
// ask for: frame `n` is drawn by the engine, then panned, zoomed and rolled as the
// scene's exported camera says. Needs `pnpm build` first, and ffmpeg for mp4 and gif.
//
//   node docs/media/render-demo.mjs frame <seconds> [--loud]  one frame as PNG
//   node docs/media/render-demo.mjs sheet [from] [to] [--loud] twelve frames, 4 x 3
//   node docs/media/render-demo.mjs mp4 [--loud]              H.264 + AAC
//   node docs/media/render-demo.mjs gif                       docs/media/debugging.gif
//
// --loud is the cut for social media: harder shakes, flashes, and the sound turned up
// to -20 LUFS. Everything is written to --out=<dir>, by default a folder in the system's
// temporary directory; gif writes the README's GIF in place.
import { spawn } from "node:child_process";
import console from "node:console";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = pathToFileURL(path.join(here, "..", "..", "dist") + path.sep);
/**
 * Imports a built module; the JSDoc cast at each call names its source for the types.
 *
 * @param {string | URL} file
 * @returns {Promise<unknown>}
 */
const load = (file) => import(new URL(file, dist).href);

const { drawFrame } = /** @type {typeof import("../../src/draw/frame.js")} */ (
  await load("draw/frame.js")
);
const { loadScene } = /** @type {typeof import("../../src/export/loader.js")} */ (
  await load("export/loader.js")
);
const { createRasteriser } =
  /** @type {typeof import("../../src/export/raster.js")} */ (
    await load("export/raster.js")
  );
const { mixScene } = /** @type {typeof import("../../src/audio/mix.js")} */ (
  await load("audio/mix.js")
);
const { encodeWav } = /** @type {typeof import("../../src/audio/wav.js")} */ (
  await load("audio/wav.js")
);
const { frameCount } = /** @type {typeof import("../../src/timeline/time.js")} */ (
  await load("timeline/time.js")
);

const argv = process.argv.slice(2);
const loud = argv.includes("--loud");
const outFlag = argv.find((a) => a.startsWith("--out="))?.slice("--out=".length);
const [mode = "sheet", a1, a2] = argv.filter((a) => !a.startsWith("--"));

const file = path.join(here, "debugging.ts");
const scene = await loadScene(file, {
  notice: (line) => {
    console.error(line);
  },
});
const demo = /** @type {typeof import("./debugging.ts")} */ (
  await load(pathToFileURL(file))
);
const camera = loud ? demo.loudCamera : demo.camera;
const flashes = loud ? demo.flashes : () => [];

const { width, height, timeline } = scene;
const { fps, duration } = timeline;
if (duration === null) throw new Error("the scene sets no duration");
const total = frameCount(duration, fps);
const out = outFlag ?? mkdtempSync(path.join(tmpdir(), "charade-demo-"));
mkdirSync(out, { recursive: true });
const name = loud ? "debugging-loud" : "debugging";
const raster = createRasteriser();

/**
 * Draws frame `n` through the camera. The view is held inside the canvas, so a pan never
 * shows past the row's edge.
 *
 * @param {import("../../src/draw/context.js").DrawingContext} ctx
 * @param {number} n
 */
function paint(ctx, n) {
  const t = n / fps;
  const cam = camera(t);
  const z = demo.view.zoom * cam.zoom;
  const unit = height / 2.5;
  /** @type {(v: number, size: number) => number} */
  const hold = (v, size) =>
    Math.min(size - size / (2 * z), Math.max(size / (2 * z), v));
  const px = hold(width / 2 + (demo.view.focus.x + cam.x) * unit, width);
  const py = hold(height - 0.3 * unit - (demo.view.focus.y + cam.y) * unit, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(cam.rot);
  ctx.scale(z, z);
  ctx.translate(-px, -py);
  drawFrame(underCamera(/** @type {Skia} */ (ctx)), scene, n);
  ctx.restore();
  for (const { colour, alpha } of flashes(t)) {
    if (alpha <= 0) continue;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

/**
 * drawFrame resets the context and sets absolute transforms; under a camera, the reset
 * is skipped and each transform is composed with the one in force when drawFrame asks
 * for `setTransform`. The README's GIF was drawn this way, so it stays so.
 *
 * @param {Skia} ctx
 * @returns {import("../../src/draw/context.js").DrawingContext}
 */
function underCamera(ctx) {
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === "reset") return () => undefined;
      if (prop === "setTransform") {
        const base = target.getTransform();
        return (/** @type {Matrix} */ ...m) => {
          target.setTransform(base);
          target.transform(...m);
        };
      }
      /** @type {unknown} */
      const value = Reflect.get(target, prop);
      /** @type {unknown} */
      const bound = typeof value === "function" ? value.bind(target) : value;
      return bound;
    },
  });
}

/** @typedef {[number, number, number, number, number, number]} Matrix */
/**
 * The skia-canvas context the rasteriser hands over, which has the matrix getter the
 * package's drawing interface leaves out.
 *
 * @typedef {import("../../src/draw/context.js").DrawingContext & {
 *   getTransform(): unknown;
 *   setTransform(matrix: unknown): void;
 * }} Skia
 */

/** @param {string[]} args */
function ffmpeg(args, input = "ignore") {
  const child = spawn("ffmpeg", ["-y", "-loglevel", "error", ...args], {
    stdio: [input === "pipe" ? "pipe" : "ignore", "inherit", "inherit"],
  });
  const done = new Promise((resolve, reject) => {
    child.on("close", (code) => {
      if (code === 0) resolve(undefined);
      else reject(new Error(`ffmpeg exited with ${String(code)}`));
    });
  });
  return { child, done };
}

/** @param {number} n */
const png = (n) =>
  raster.png(width, height, (ctx) => {
    paint(ctx, n);
  });

async function mp4() {
  const wav = path.join(out, `${name}.wav`);
  writeFileSync(wav, encodeWav(mixScene(timeline, total)));
  const target = path.join(out, `${name}.mp4`);
  const audio = loud ? ["-af", "loudnorm=I=-20:TP=-1:LRA=11"] : [];
  const { child, done } = ffmpeg(
    [
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${String(width)}x${String(height)}`,
      "-r",
      String(fps),
      "-i",
      "-",
      "-i",
      wav,
      "-map",
      "0:v",
      "-map",
      "1:a",
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "17",
      "-pix_fmt",
      "yuv420p",
      ...audio,
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      "-movflags",
      "+faststart",
      "-shortest",
      target,
    ],
    "pipe",
  );
  const stdin = child.stdin;
  if (stdin === null) throw new Error("ffmpeg has no stdin");
  for (let n = 0; n < total; n++) {
    const frame = await raster.rgba(width, height, (ctx) => {
      paint(ctx, n);
    });
    if (!stdin.write(frame)) {
      await new Promise((resolve) => stdin.once("drain", resolve));
    }
  }
  stdin.end();
  await done;
  return target;
}

if (mode === "frame") {
  const n = Math.round(Number(a1 ?? 0) * fps);
  const target = path.join(out, `${name}-f${String(n)}.png`);
  writeFileSync(target, await png(n));
  console.log(target);
} else if (mode === "sheet") {
  const from = Number(a1 ?? 0);
  const to = Number(a2 ?? duration / 1e6 - 1 / fps);
  const frames = Array.from({ length: 12 }, (_, i) =>
    Math.round((from + ((to - from) * i) / 11) * fps),
  );
  const tiles = path.join(out, "tiles");
  mkdirSync(tiles, { recursive: true });
  for (const [i, n] of frames.entries()) {
    writeFileSync(path.join(tiles, `t${String(i).padStart(2, "0")}.png`), await png(n));
  }
  const target = path.join(out, `${name}-sheet.png`);
  await ffmpeg([
    "-i",
    path.join(tiles, "t%02d.png"),
    "-vf",
    "scale=300:-1,drawbox=c=gray:t=1,tile=4x3",
    "-frames:v",
    "1",
    target,
  ]).done;
  console.log(`${target} (${frames.map((n) => (n / fps).toFixed(2)).join(" ")} s)`);
} else if (mode === "mp4") {
  console.log(await mp4());
} else if (mode === "gif") {
  const source = await mp4();
  const target = path.join(here, "debugging.gif");
  await ffmpeg([
    "-i",
    source,
    "-vf",
    "fps=15,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
    "-loop",
    "0",
    target,
  ]).done;
  console.log(target);
} else {
  console.error(`unknown mode ${mode}: use frame, sheet, mp4 or gif`);
  process.exitCode = 2;
}
