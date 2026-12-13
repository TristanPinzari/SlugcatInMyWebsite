import type { AtlasImages } from "./atlas";

// Opcodes from web/SlugcatWasm/DrawCommandBuffer.cs (keep in sync).
const SPRITE = 1;
const TRIANGLES = 2;
const POLYGON = 3;
const POLYLINE = 4;
const CIRCLE = 5;
const EMBED = 6;
const TEXTURED_TAIL = 7;

const DEG = Math.PI / 180;

/** CSS color from a signed 32-bit ARGB integer. */
function css(argb: number): string {
  const v = argb >>> 0;
  return `rgba(${(v >>> 16) & 255},${(v >>> 8) & 255},${v & 255},${((v >>> 24) & 255) / 255})`;
}

/** A scratch canvas and its pixels for drawing one pixel-art tail. */
interface TailScratch {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  image: ImageData;
  pixels: Uint32Array;
}
// One scratch canvas per tail drawn in a frame (reused from frame to frame,
// grown when needed), not one shared by all tails: Safari (WebKit, so every
// iPhone browser) can copy a canvas drawn with drawImage later in the frame,
// after the next tail has overwritten it, which swapped tails between Slugcats.
const tailPool: TailScratch[] = [];
let tailsThisFrame = 0;

/**
 * Draws the tail triangles the way Rain World does: rasterized at 1 pixel per
 * character-space unit with hard edges, then scaled up by the caller's
 * transform with smoothing off, so the tail gets the same chunky pixels as the
 * sprites instead of smooth vector edges.
 * `coords` holds `count` triangles as x1,y1,x2,y2,x3,y3 starting at `start`.
 *
 * The pixels are worked out here (a pixel is tail if its center is inside a
 * triangle) and written in one go, rather than filling the triangles on a
 * canvas (always anti-aliased) and reading the pixels back to harden them:
 * reading a canvas back every frame is slow in some browsers (Firefox: most
 * of its drawing time).
 */
function drawPixelTail(
  ctx: CanvasRenderingContext2D, argb: number, coords: ArrayLike<number>, start: number, count: number,
): void {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let k = start; k < start + count * 6; k += 2) {
    minX = Math.min(minX, coords[k]); maxX = Math.max(maxX, coords[k]);
    minY = Math.min(minY, coords[k + 1]); maxY = Math.max(maxY, coords[k + 1]);
  }
  const left = Math.floor(minX) - 2, top = Math.floor(minY) - 2;
  const width = Math.ceil(maxX) + 2 - left, height = Math.ceil(maxY) + 2 - top;
  if (!(width > 0 && height > 0) || width > 512 || height > 512) return;

  const scratch = nextTailScratch(width, height);
  const stride = scratch.canvas.width, pixels = scratch.pixels;

  // RGBA bytes in memory, read as one little-endian 32-bit number.
  const v = argb >>> 0;
  const color = ((((v >>> 24) & 255) << 24) | ((v & 255) << 16) | (v & 0xff00) | ((v >>> 16) & 255)) >>> 0;
  for (let k = start; k < start + count * 6; k += 6) {
    const ax = coords[k] - left, ay = coords[k + 1] - top;
    const bx = coords[k + 2] - left, by = coords[k + 3] - top;
    const cx = coords[k + 4] - left, cy = coords[k + 5] - top;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) continue;
    const sign = area > 0 ? 1 : -1; // either winding
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        // Inside when the pixel center is on the inner side of all three edges.
        if (((bx - ax) * (py - ay) - (by - ay) * (px - ax)) * sign < 0) continue;
        if (((cx - bx) * (py - by) - (cy - by) * (px - bx)) * sign < 0) continue;
        if (((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) * sign < 0) continue;
        pixels[y * stride + x] = color;
      }
    }
  }
  scratch.ctx.putImageData(scratch.image, 0, 0);
  ctx.drawImage(scratch.canvas, 0, 0, width, height, left, top, width, height);
}

/** This frame's next tail scratch canvas, at least width x height, cleared. */
function nextTailScratch(width: number, height: number): TailScratch {
  let scratch = tailPool[tailsThisFrame];
  if (!scratch || scratch.canvas.width < width || scratch.canvas.height < height) {
    const canvas = new OffscreenCanvas(Math.max(width, scratch?.canvas.width ?? 0), Math.max(height, scratch?.canvas.height ?? 0));
    const image = new ImageData(canvas.width, canvas.height);
    scratch = { canvas, ctx: canvas.getContext("2d")!, image, pixels: new Uint32Array(image.data.buffer) };
    tailPool[tailsThisFrame] = scratch;
  }
  tailsThisFrame++;
  // Clear the whole scratch canvas, not just this tail's box: scaled
  // nearest-neighbor drawImage can sample one pixel past the source rect, and
  // leftovers from a bigger previous tail there showed up as thin lines.
  scratch.pixels.fill(0);
  return scratch;
}

interface TailMesh {
  /** Vertex indices, three per triangle. */
  triangles: number[][];
  /** Where each vertex sits on the texture: along it from root (0) to tip (1), across from one edge to the other. */
  u: number[];
  v: number[];
}
const tailMeshes = new Map<number, TailMesh>();

/**
 * The tail mesh for `count` vertices (15 for the game's four segments; a
 * custom tail shape has more or fewer): its triangles, as
 * SlugcatSpriteComposer.TailTrianglesFor gives them, and texture coordinates.
 */
function tailMesh(count: number): TailMesh {
  let mesh = tailMeshes.get(count);
  if (mesh) return mesh;
  const segments = (count + 1) / 4, tip = count - 1, last = (count - 1) / 2;
  const triangles: number[][] = [];
  for (let i = 0; i < segments; i++) {
    const b = i * 4;
    triangles.push([b, b + 1, b + 2]);
    if (i < segments - 1) triangles.push([b + 1, b + 2, b + 3]);
  }
  for (let i = 0; i < segments - 1; i++) {
    const b = i * 4 + 2;
    triangles.push([b, b + 1, b + 2], [b + 1, b + 2, b + 3]);
  }
  mesh = {
    triangles,
    u: Array.from({ length: count }, (_, i) => (i === tip ? 1 : Math.floor(i / 2) / last)),
    v: Array.from({ length: count }, (_, i) => (i === tip ? 0.5 : i % 2)),
  };
  tailMeshes.set(count, mesh);
  return mesh;
}

/**
 * A Dress My Slugcat skin's tail: the tail mesh with its TailTexture stretched
 * over it, rasterized at 1 pixel per character-space unit like the plain tail
 * (each pixel takes the texture's pixel at its spot, nearest), tinted
 * (multiplied) by argb. `vertices` holds `count` vertices (15 for the game's
 * tail) as x, y from `start`; the texture is the atlas's region fx, fy, fw, fh,
 * of which the part from v0 to v1 down it is used (a third, for DMS's
 * asymmetric tails).
 */
function drawTexturedTail(
  ctx: CanvasRenderingContext2D, texture: ImageData | undefined, fx: number, fy: number, fw: number, fh: number,
  v0: number, v1: number, argb: number, count: number, vertices: ArrayLike<number>, start: number,
): void {
  if (!texture || fw < 1 || fh < 1 || count < 7 || (count + 1) % 4 !== 0) return;
  const { triangles, u: texU, v: texV } = tailMesh(count);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let k = start; k < start + count * 2; k += 2) {
    minX = Math.min(minX, vertices[k]); maxX = Math.max(maxX, vertices[k]);
    minY = Math.min(minY, vertices[k + 1]); maxY = Math.max(maxY, vertices[k + 1]);
  }
  const left = Math.floor(minX) - 2, top = Math.floor(minY) - 2;
  const width = Math.ceil(maxX) + 2 - left, height = Math.ceil(maxY) + 2 - top;
  if (!(width > 0 && height > 0) || width > 512 || height > 512) return;
  const scratch = nextTailScratch(width, height);
  const stride = scratch.canvas.width, pixels = scratch.pixels;

  const v = argb >>> 0;
  const tintA = ((v >>> 24) & 255) / 255, tintR = ((v >>> 16) & 255) / 255, tintG = ((v >>> 8) & 255) / 255, tintB = (v & 255) / 255;
  const texels = texture.data, textureWidth = texture.width;
  for (const [ia, ib, ic] of triangles) {
    const ax = vertices[start + ia * 2] - left, ay = vertices[start + ia * 2 + 1] - top;
    const bx = vertices[start + ib * 2] - left, by = vertices[start + ib * 2 + 1] - top;
    const cx = vertices[start + ic * 2] - left, cy = vertices[start + ic * 2 + 1] - top;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        // Barycentric weights of the pixel center; all >= 0 inside the triangle.
        const wa = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
        const wb = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
        const wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const u = wa * texU[ia] + wb * texU[ib] + wc * texU[ic];
        const vv = v0 + (wa * texV[ia] + wb * texV[ib] + wc * texV[ic]) * (v1 - v0);
        const tx = fx + Math.min(fw - 1, Math.max(0, Math.floor(u * fw)));
        const ty = fy + Math.min(fh - 1, Math.max(0, Math.floor(vv * fh)));
        const t = (ty * textureWidth + tx) * 4;
        const alpha = Math.round(texels[t + 3] * tintA);
        if (alpha === 0) continue;
        // RGBA bytes in memory, read as one little-endian 32-bit number.
        pixels[y * stride + x] = ((alpha << 24) |
          (Math.round(texels[t + 2] * tintB) << 16) | (Math.round(texels[t + 1] * tintG) << 8) |
          Math.round(texels[t] * tintR)) >>> 0;
      }
    }
  }
  scratch.ctx.putImageData(scratch.image, 0, 0);
  ctx.drawImage(scratch.canvas, 0, 0, width, height, left, top, width, height);
}

/**
 * Restricts drawing to outside every terrain rectangle, so the buried part of
 * a lodged spear isn't drawn over the element it's stuck in (solid terrain
 * covers it in the game). Clip regions can only be intersected, so this
 * intersects "everything except rectangle k" for each k. `holes` is flat
 * [x, y, width, height, ...] in viewport CSS pixels.
 *
 * Only the rectangles that overlap `area` (what's drawn under the clip, in
 * device pixels; null: unknown) are cut out: a clip per terrain element on
 * the page, every frame, made Firefox slow to a crawl while a spear was stuck
 * in something, and the others can't hide any of it anyway.
 */
function clipOutTerrain(ctx: CanvasRenderingContext2D, holes: ArrayLike<number>, dpr: number, area: Bounds | null): void {
  const { width, height } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let k = 0; k + 3 < holes.length; k += 4) {
    const x = holes[k] * dpr, y = holes[k + 1] * dpr, w = holes[k + 2] * dpr, h = holes[k + 3] * dpr;
    if (area && (x > area.right || x + w < area.left || y > area.bottom || y + h < area.top)) continue;
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(x, y, w, h);
    ctx.clip("evenodd");
  }
}

interface Bounds { left: number; top: number; right: number; bottom: number }

/**
 * Where the commands from `i` up to the next EMBED off draw, in device pixels
 * (a little generous), given the pet's transform; null for commands this
 * doesn't measure (everything is clipped then, as before).
 */
function embeddedArea(data: ArrayLike<number>, i: number, end: number, scale: number, offsetX: number, offsetY: number): Bounds | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const add = (x: number, y: number, radius: number) => {
    const x0 = (x - radius) * scale + offsetX, x1 = (x + radius) * scale + offsetX;
    const y0 = (y - radius) * scale + offsetY, y1 = (y + radius) * scale + offsetY;
    left = Math.min(left, x0, x1); right = Math.max(right, x0, x1);
    top = Math.min(top, y0, y1); bottom = Math.max(bottom, y0, y1);
  };
  while (i < end) {
    const op = data[i++];
    if (op === EMBED) break;
    if (op === SPRITE) {
      // atlas, fx, fy, fw, fh, x, y, rotation, sx, sy, lx, ly, argb: any rotation fits in the farthest corner's distance.
      const fw = data[i + 3], fh = data[i + 4], x = data[i + 5], y = data[i + 6];
      const sx = Math.abs(data[i + 8]), sy = Math.abs(data[i + 9]), lx = data[i + 10], ly = data[i + 11];
      const far = Math.hypot(Math.max(Math.abs(lx), Math.abs(lx + fw)), Math.max(Math.abs(ly), Math.abs(ly + fh)));
      add(x, y, far * Math.max(sx, sy) + 1);
      i += 13;
    } else if (op === POLYLINE) {
      const lineWidth = data[i + 1], n = data[i + 2];
      for (let p = 0; p < n; p++) add(data[i + 3 + p * 2], data[i + 4 + p * 2], lineWidth + 1);
      i += 3 + n * 2;
    } else {
      return null;
    }
  }
  return left <= right ? { left, top, right, bottom } : null;
}

/**
 * Replays one frame of draw commands from SlugcatWeb.Frame:
 *   petCount, then per pet: scale, offsetX, offsetY, commandLength, commands...
 * Character-space p maps to CSS pixels as p * scale + offset; the canvas is
 * sized in device pixels, so everything is additionally scaled by `dpr`.
 * `terrain` is the terrain elements as flat [x, y, width, height, ...] in
 * viewport CSS pixels, used to hide the buried part of lodged spears.
 */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  data: ArrayLike<number>,
  atlases: AtlasImages,
  dpr: number,
  terrain: ArrayLike<number> = [],
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false; // pixel art, as in Rain World
  tailsThisFrame = 0;

  let i = 0;
  const petCount = data[i++];
  for (let pet = 0; pet < petCount; pet++) {
    const scale = data[i++] * dpr;
    const offsetX = data[i++] * dpr;
    const offsetY = data[i++] * dpr;
    const end = i + 1 + data[i];
    i++;
    let embedded = false;
    while (i < end) {
      ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
      const op = data[i++];
      switch (op) {
        case SPRITE: {
          const atlas = data[i++];
          const fx = data[i++], fy = data[i++], fw = data[i++], fh = data[i++];
          const x = data[i++], y = data[i++], rotation = data[i++];
          const sx = data[i++], sy = data[i++], lx = data[i++], ly = data[i++];
          const argb = data[i++];
          const image = atlases.get(atlas, argb);
          if (!image) break;
          ctx.translate(x, y);
          ctx.rotate(rotation * DEG);
          ctx.scale(sx, sy);
          ctx.globalAlpha = ((argb >>> 24) & 255) / 255;
          ctx.drawImage(image, fx, fy, fw, fh, lx, ly, fw, fh);
          ctx.globalAlpha = 1;
          break;
        }
        case TRIANGLES: { // the tail mesh
          const argb = data[i++];
          const count = data[i++];
          drawPixelTail(ctx, argb, data, i, count);
          i += count * 6;
          break;
        }
        case POLYGON: {
          ctx.fillStyle = css(data[i++]);
          const n = data[i++];
          ctx.beginPath();
          for (let p = 0; p < n; p++) ctx[p === 0 ? "moveTo" : "lineTo"](data[i++], data[i++]);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case POLYLINE: {
          ctx.strokeStyle = css(data[i++]);
          ctx.lineWidth = data[i++];
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          const n = data[i++];
          ctx.beginPath();
          for (let p = 0; p < n; p++) ctx[p === 0 ? "moveTo" : "lineTo"](data[i++], data[i++]);
          ctx.stroke();
          break;
        }
        case CIRCLE: {
          ctx.fillStyle = css(data[i++]);
          const x = data[i++], y = data[i++], r = data[i++];
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case TEXTURED_TAIL: { // a skin's tail
          const atlas = data[i++];
          const fx = data[i++], fy = data[i++], fw = data[i++], fh = data[i++];
          const v0 = data[i++], v1 = data[i++];
          const argb = data[i++], count = data[i++];
          drawTexturedTail(ctx, atlases.pixels(atlas), fx, fy, fw, fh, v0, v1, argb, count, data, i);
          i += count * 2;
          break;
        }
        case EMBED: {
          const on = data[i++] === 1;
          if (on && !embedded) {
            ctx.save();
            clipOutTerrain(ctx, terrain, dpr, embeddedArea(data, i, end, scale, offsetX, offsetY));
          } else if (!on && embedded) {
            ctx.restore();
          }
          embedded = on;
          break;
        }
        default:
          throw new Error(`Unknown Slugcat draw opcode ${op} at ${i - 1}`);
      }
    }
    if (embedded) ctx.restore();
  }
}
