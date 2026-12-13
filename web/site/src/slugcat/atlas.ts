import type { SlugcatApi } from "./runtime";

/**
 * Atlas images by atlas index (the index the C# side uses in SPRITE commands),
 * plus a cache of tinted copies: Rain World tints white sprites by multiplying
 * their color, which canvas 2D cannot do per draw call.
 */
export class AtlasImages {
  private readonly images: ImageBitmap[] = [];
  private readonly tinted = new Map<string, OffscreenCanvas | ImageBitmap>();
  private readonly pixelData = new Map<number, ImageData>();
  /**
   * Called when an atlas's image is set or cleared (a skin added or removed),
   * for keeping a copy elsewhere (the extension draws in another thread from
   * the one that loads them).
   */
  onImage: ((atlasIndex: number, image: ImageBitmap | undefined) => void) | null = null;

  get count(): number {
    return this.images.length;
  }

  /** Every atlas image there is now, by atlas index. */
  entries(): Array<[number, ImageBitmap]> {
    return this.images.flatMap((image, index) => (image ? [[index, image] as [number, ImageBitmap]] : []));
  }

  /**
   * Fetches every atlas listed in <baseUrl>atlas/index.json, registers its metadata with
   * the simulation and decodes its PNG. Missing atlases are not an error: the
   * simulation then draws the procedural fallback body.
   */
  static async load(api: SlugcatApi, baseUrl: string): Promise<AtlasImages> {
    const atlases = new AtlasImages();
    const atlasBase = new URL("atlas/", baseUrl);
    const index = await fetch(new URL("index.json", atlasBase)).catch(() => null);
    if (!index?.ok) return atlases;
    const files = (await index.json()) as string[];
    for (const file of files) {
      const response = await fetch(new URL(file, atlasBase));
      if (!response.ok) continue;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const [atlasIndex, pngOffset, pngLength] = Array.from(api.RegisterAtlas(bytes, file));
      const png = new Blob([bytes.slice(pngOffset, pngOffset + pngLength)], { type: "image/png" });
      atlases.images[atlasIndex] = await createImageBitmap(png);
    }
    return atlases;
  }

  /**
   * The image for an atlas index the simulation handed out (a Dress My
   * Slugcat skin's sprite sheet, SlugcatWeb.AddSkinSheet).
   */
  setImage(atlasIndex: number, image: ImageBitmap): void {
    this.images[atlasIndex] = image;
    this.onImage?.(atlasIndex, image);
    this.pixelData.delete(atlasIndex);
    for (const key of [...this.tinted.keys()]) if (key.startsWith(`${atlasIndex}:`)) this.tinted.delete(key);
  }

  /** Forgets an atlas's image (a skin that was removed or replaced). */
  clearImage(atlasIndex: number): void {
    delete this.images[atlasIndex];
    this.onImage?.(atlasIndex, undefined);
    this.pixelData.delete(atlasIndex);
    for (const key of [...this.tinted.keys()]) if (key.startsWith(`${atlasIndex}:`)) this.tinted.delete(key);
  }

  /** The atlas's pixels (read once, then kept), for drawing a skin's tail texture. */
  pixels(atlasIndex: number): ImageData | undefined {
    let data = this.pixelData.get(atlasIndex);
    const image = this.images[atlasIndex];
    if (!data && image) {
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      data = ctx.getImageData(0, 0, image.width, image.height);
      this.pixelData.set(atlasIndex, data);
    }
    return data;
  }

  /** The atlas multiplied by an opaque RGB color (alpha is applied when drawing). */
  get(atlasIndex: number, argb: number): CanvasImageSource | undefined {
    const image = this.images[atlasIndex];
    if (!image) return undefined;
    const rgb = argb & 0xffffff;
    if (rgb === 0xffffff) return image;
    const key = `${atlasIndex}:${rgb}`;
    let canvas = this.tinted.get(key);
    if (!canvas) {
      canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      ctx.globalCompositeOperation = "multiply"; // color *= tint
      ctx.fillStyle = `#${rgb.toString(16).padStart(6, "0")}`;
      ctx.fillRect(0, 0, image.width, image.height);
      ctx.globalCompositeOperation = "destination-in"; // restore the sprite alpha
      ctx.drawImage(image, 0, 0);
      this.tinted.set(key, canvas);
      // As an ImageBitmap, which some browsers (Firefox) draw much faster than
      // a canvas; the canvas stands in until it's ready.
      createImageBitmap(canvas).then((bitmap) => this.tinted.set(key, bitmap), () => {});
    }
    return canvas;
  }
}
