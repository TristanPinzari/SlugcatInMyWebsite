// The simulation frame: an extension page in an invisible iframe laid over the
// site. Being an extension page, it can compile WebAssembly even on sites whose
// Content Security Policy forbids it on the page itself. The simulation runs in
// a worker (sim.ts), off the page's main thread: this page hands it the port to
// the content script (protocol.ts), tells it what only a page can read (the
// saved looks and frame rate in chrome.storage, when the skins change), and
// draws the frames it sends back. (Drawing here rather than in the worker:
// Firefox draws a worker's canvas without the graphics card.)
import { AtlasImages } from "../../site/src/slugcat/atlas";
import { renderFrame } from "../../site/src/slugcat/renderer";
import { FRAME_RATE_KEY, readFrameRate } from "./settings";
import type { FromSim, ToSim } from "./sim";
import { listLooks, LOOKS_KEY, SKINS_VERSION_KEY } from "./skins";

const canvas = document.getElementById("slugcats") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
// The worker's atlas images, to draw with (it sends them as it loads them).
const atlases = new AtlasImages();
let worker: Worker | null = null;
// The newest frame from the worker, not drawn yet.
let next: Extract<FromSim, { type: "draw" }> | null = null;

const send = (message: ToSim, transfer: Transferable[] = []) => worker?.postMessage(message, transfer);

// The content script sends a MessagePort once this page has loaded; everything
// else goes over that port (which the site's own scripts can't reach), straight
// to the worker.
window.addEventListener("message", (event) => {
  if (event.source !== window.parent || worker || event.ports.length !== 1) return;
  const port = event.ports[0];
  worker = new Worker(chrome.runtime.getURL("sim.js"));
  worker.addEventListener("error", (e) => console.warn(`Slugcats failed to start: ${e.message}`));
  worker.onmessage = (e: MessageEvent<FromSim>) => {
    const message = e.data;
    if (message.type === "draw") next = message;
    else if (message.image) atlases.setImage(message.index, message.image);
    else atlases.clearImage(message.index);
  };
  void Promise.all([listLooks().catch(() => []), chrome.storage.local.get(FRAME_RATE_KEY).catch(() => ({}))]).then(([looks, stored]) => {
    send({
      type: "start", base: chrome.runtime.getURL("slugcat/"), port, looks, width: window.innerWidth, height: window.innerHeight,
      hidden: document.hidden, frameRate: readFrameRate((stored as Record<string, unknown>)[FRAME_RATE_KEY]),
    }, [port]);
  });
  requestAnimationFrame(draw);
});

/** Draws the worker's newest frame, once per screen refresh (the canvas keeps the last one until then). */
function draw(): void {
  if (next) {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * dpr), height = Math.round(window.innerHeight * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    renderFrame(ctx, next.data, atlases, dpr, next.rects);
    next = null;
  }
  requestAnimationFrame(draw);
}

document.addEventListener("visibilitychange", () => send({ type: "visibility", hidden: document.hidden }));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (SKINS_VERSION_KEY in changes) send({ type: "skins" });
  if (LOOKS_KEY in changes) send({ type: "looks", looks: changes[LOOKS_KEY].newValue });
  if (FRAME_RATE_KEY in changes) send({ type: "frameRate", frameRate: readFrameRate(changes[FRAME_RATE_KEY].newValue) });
});
