// The simulation worker: runs the .NET simulation for the simulation frame
// (frame.ts), which hands it the port to the content script and draws what it
// sends back. Off the page's main thread, which Firefox shares with the
// iframe: there the simulation's few milliseconds a frame were time the page
// couldn't scroll in. (The drawing stays in the frame: Firefox draws a
// worker's canvas without the graphics card, slower than all of this.) It's
// fed by the content script with the page's terrain, scroll and pointer (see
// protocol.ts), and by the frame with what only a page can read (the looks in
// chrome.storage). It also loads the Dress My Slugcat skins the Slugcats'
// looks use (skins.ts: added on the options page), sending their images on to
// the frame, and dresses each Slugcat in its look.
import { AtlasImages } from "../../site/src/slugcat/atlas";
import { loadConfig } from "../../site/src/slugcat/config";
import type { KeyedSlugcat, SlugcatSpec } from "../../site/src/slugcat/engine";
import { loadSlugcatRuntime, type SlugcatApi } from "../../site/src/slugcat/runtime";
import type { FromFrame, ToFrame } from "./protocol";
import {
  EMPTY_SKIN, listSkins, loadSkinsInto, LOOK_PREFIX, lookFor, parseLooks,
  type LoadedSkin, type Look, type StoredSkin,
} from "./skins";

/** What the frame (frame.ts) tells the worker. */
export type ToSim =
  | {
    type: "start";
    /** URL of the slugcat folder (holding _framework/ and atlas/), ending in "/". */
    base: string;
    /** To the content script (protocol.ts). */
    port: MessagePort;
    looks: unknown;
    /** The window's size (CSS px). */
    width: number;
    height: number;
    hidden: boolean;
    /** The most frames a second to simulate (settings.ts FRAME_RATE_KEY; 0: every screen refresh). */
    frameRate: number;
  }
  /** The frame rate setting changed. */
  | { type: "frameRate"; frameRate: number }
  /** The tab was hidden or shown: the simulation pauses meanwhile (Chrome keeps a worker's frames coming in a hidden tab). */
  | { type: "visibility"; hidden: boolean }
  /** The saved looks changed (chrome.storage). */
  | { type: "looks"; looks: unknown }
  /** The skins in the database changed (added on the options page). */
  | { type: "skins" };

/** What the worker tells the frame. */
export type FromSim =
  /** An atlas's image, to draw with (none: it was removed). */
  | { type: "image"; index: number; image?: ImageBitmap }
  /** A frame to draw: SlugcatWeb.Frame's commands, and the terrain rectangles they're drawn against (renderer.ts). */
  | { type: "draw"; data: Float64Array; rects: number[] };

/** A worker's own scope (the extension's TypeScript setup knows the page's). */
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ToSim>) => void) | null;
  postMessage(message: FromSim, transfer?: Transferable[]): void;
  requestAnimationFrame(callback: (time: number) => void): number;
};
const toFrame = (message: FromSim, transfer: Transferable[] = []) => scope.postMessage(message, transfer);

/** Pointer presses within this distance of a Slugcat's center count as on it (CSS px), by size. */
const HIT_RADIUS = { Small: 24, Normal: 34, Large: 48 } as const;

let port: MessagePort | null = null;
let size = { width: 0, height: 0 };
let hidden = false;
let frameRate = 0;
/** When the next frame is due, with a frame rate set (ms, as requestAnimationFrame's time). */
let due = 0;
/** Whether a frame is due (the loop runs while there's a simulation and the tab is shown). */
let running = false;
let api: SlugcatApi | null = null;
let atlases: AtlasImages | null = null;
let input: Extract<ToFrame, { type: "input" }> | null = null;
let pressed = false;
let sound = false;
let collide = false;
let still = false;
let tPose = false;
let wanted: KeyedSlugcat[] = [];
// Slugcats in the simulation, by key (as in the website's engine).
// (`dressed`: the look last given to the simulation, to skip unchanged ones.)
const live = new Map<string, SlugcatSpec & { id: number; dressed?: string }>();
// Bodies to put in place (from another tab) once their Slugcat exists.
const pendingPlace = new Map<string, number[]>();
// The skins loaded into the simulation, by id.
const loadedSkins = new Map<string, LoadedSkin>();
// What the Slugcats can wear: the loaded skins' parts and tails, and the looks.
let skinInfo: Array<Pick<StoredSkin, "id" | "parts" | "tail">> = [];
let looks: Look[] = [];
// A look the options page's dresser is trying (in place of the saved one), if any.
let tried: Look | null = null;

const post = (message: FromFrame) => port?.postMessage(message);

/** The looks to wear: the saved ones, with the one the dresser is trying on in place of its own. */
function wearableLooks(): Look[] {
  return tried ? [tried, ...looks.filter((l) => l.id !== tried!.id)] : looks;
}

/** Gives a Slugcat its look (`pet.skin`), if that changed. */
function dress(pet: SlugcatSpec & { id: number; dressed?: string }): void {
  if (!api) return;
  const look = lookFor(pet.skin, skinInfo, wearableLooks());
  const key = JSON.stringify(look);
  if (key === pet.dressed) return;
  pet.dressed = key;
  api.SetPetLook(pet.id, look.parts, look.skins, look.colors, look.tail, look.asymmetricTail);
}

/**
 * Makes the simulation match `wanted`: spawn new keys, remove missing ones,
 * and apply character/size/pup changes to the rest.
 */
function reconcile(): void {
  if (!api || !input) return;
  const keys = new Set(wanted.map((pet) => pet.key));
  for (const [key, pet] of live) {
    if (keys.has(key)) continue;
    api.RemovePet(pet.id);
    live.delete(key);
  }
  for (const spec of wanted) {
    const pet = live.get(spec.key);
    if (!pet) {
      // Drop in from the top, somewhere in the middle half of the window.
      const x = input.width * (0.25 + Math.random() * 0.5);
      const id = api.AddPet(spec.slugcat, x, 60, (Math.random() * 2 ** 31) | 0);
      if (id === 0) continue; // maxSlugcats reached
      api.SetSize(id, spec.size);
      if (spec.pup) api.SetPup(id, true);
      if (still) api.SetPetStill(id, true);
      if (tPose) api.SetPetTPose(id, true);
      const added = { id, slugcat: spec.slugcat, size: spec.size, pup: spec.pup, skin: spec.skin };
      live.set(spec.key, added);
      dress(added);
      const motion = pendingPlace.get(spec.key);
      if (motion) api.SetPetMotion(id, motion);
      pendingPlace.delete(spec.key);
      continue;
    }
    if (pet.slugcat !== spec.slugcat) api.SetSlugcat(pet.id, (pet.slugcat = spec.slugcat));
    if (pet.size !== spec.size) api.SetSize(pet.id, (pet.size = spec.size));
    if (pet.pup !== spec.pup) api.SetPup(pet.id, (pet.pup = spec.pup));
    pet.skin = spec.skin;
    dress(pet);
  }
}

/** The skins the Slugcats' looks use (including a look the dresser is trying on). */
function wornSkins(): Set<string> {
  const ids = new Set<string>();
  for (const spec of wanted) {
    if (!spec.skin?.startsWith(LOOK_PREFIX)) continue;
    const id = spec.skin.slice(LOOK_PREFIX.length);
    const look = wearableLooks().find((l) => l.id === id);
    for (const { skin } of Object.values(look?.parts ?? {})) if (skin && skin !== EMPTY_SKIN) ids.add(skin);
  }
  return ids;
}

// Every skin in the extension's database (their images are only decoded when loaded).
let allSkins: StoredSkin[] | null = null;

/**
 * Loads the skins the Slugcats wear that aren't loaded yet (only those: a
 * pack can hold a hundred skins, and every page has its own copy of the
 * simulation), then dresses the Slugcats again. `relist`: the skins in the
 * database changed (added, replaced or removed), so read them again.
 * Skins stay loaded once worn, so trying on and switching back is quick.
 */
// One load at a time: changes that come in during a load wait for it.
let skinsLoading: Promise<void> = Promise.resolve();
function loadSkins(relist = false): Promise<void> {
  skinsLoading = skinsLoading.then(async () => {
    if (!api || !atlases) return;
    try {
      if (relist || !allSkins) {
        allSkins = await listSkins();
        skinInfo = allSkins.map(({ id, parts, tail }) => ({ id, parts, tail }));
      }
      const worn = wornSkins();
      const toLoad = allSkins.filter((skin) => worn.has(skin.id) || loadedSkins.has(skin.id));
      const changed = relist || toLoad.some((skin) => loadedSkins.get(skin.id)?.added !== skin.added);
      if (!changed) return;
      await loadSkinsInto(api, atlases, toLoad, loadedSkins);
    } catch (error) {
      console.warn("Slugcat skins couldn't be loaded:", error);
    }
    // (Again even if unchanged: a look can now find a skin it names.)
    for (const pet of live.values()) {
      pet.dressed = undefined;
      dress(pet);
    }
  });
  return skinsLoading;
}

/** A message from the content script (protocol.ts). */
function handle(message: ToFrame): void {
  switch (message.type) {
    case "input":
      if (message.pressed) pressed = true;
      input = message;
      if (api && live.size < wanted.length) reconcile(); // the first input makes them appear
      break;
    case "slugcats":
      wanted = message.slugcats;
      // (A hand-off for a Slugcat that isn't in the list, e.g. removed in another tab.)
      for (const key of pendingPlace.keys()) if (!wanted.some((pet) => pet.key === key)) pendingPlace.delete(key);
      reconcile();
      void loadSkins(); // (any skins a newly chosen look uses)
      break;
    case "tryLook":
      tried = message.look ? parseLooks([message.look])[0] ?? null : null;
      for (const pet of live.values()) dress(pet);
      void loadSkins();
      break;
    case "tPose":
      tPose = message.enabled;
      for (const pet of live.values()) api?.SetPetTPose(pet.id, tPose);
      break;
    case "still":
      still = message.enabled;
      for (const pet of live.values()) api?.SetPetStill(pet.id, still);
      break;
    case "collide":
      collide = message.enabled;
      api?.SetPetCollision(collide);
      break;
    case "sound":
      sound = message.enabled;
      api?.SetSound(sound);
      break;
    case "pointerdown":
      api?.PointerDown(message.x, message.y);
      break;
    case "pointerup":
      api?.PointerUp();
      break;
    case "place":
      for (const [key, motion] of Object.entries(message.motions)) {
        const pet = live.get(key);
        if (pet && api) api.SetPetMotion(pet.id, motion);
        else pendingPlace.set(key, motion);
      }
      break;
  }
}

/** The saved looks, from the frame (anything malformed becomes none). */
const readLooks = (stored: unknown): Look[] => (Array.isArray(stored) ? parseLooks(stored) : []);

scope.onmessage = (event) => {
  const message = event.data;
  switch (message.type) {
    case "start":
      if (port) return;
      ({ port } = message);
      size = { width: message.width, height: message.height };
      hidden = message.hidden;
      frameRate = message.frameRate;
      looks = readLooks(message.looks);
      port.onmessage = (e: MessageEvent<ToFrame>) => handle(e.data);
      void start(message.base);
      break;
    case "looks":
      looks = readLooks(message.looks);
      for (const pet of live.values()) dress(pet);
      void loadSkins();
      break;
    case "skins":
      void loadSkins(true);
      break;
    case "frameRate":
      frameRate = message.frameRate;
      break;
    case "visibility":
      hidden = message.hidden;
      run();
      break;
  }
};

/** Starts the frame loop if it should run and isn't (tick stops it while the tab is hidden). */
function run(): void {
  if (running || hidden || !api) return;
  running = true;
  scope.requestAnimationFrame(tick);
}

async function start(base: string): Promise<void> {
  try {
    // .NET takes a worker for one of its own threads (waiting for a main
    // runtime to give it work, forever) unless told it runs on its own; it
    // only works that out itself for a worker with no onmessage yet.
    (globalThis as Record<string, unknown>).dotnetSidecar = true;
    const runtime = await loadSlugcatRuntime(base);
    atlases = await AtlasImages.load(runtime, base);
    // The frame draws, so the images go to it (handed over, not copied: nothing here draws or reads them).
    const handOver = (index: number, image?: ImageBitmap) => toFrame({ type: "image", index, image }, image ? [image] : []);
    for (const [index, image] of atlases.entries()) handOver(index, image);
    atlases.onImage = handOver;
    await loadConfig(runtime, new URL("config.json", base).href);
    runtime.Initialize(size.width, size.height);
    runtime.SetSound(sound);
    runtime.SetPetCollision(collide);
    api = runtime;
    await loadSkins();
    reconcile();
    run();
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
}

let last = performance.now();
function tick(time: number): void {
  if (hidden) {
    running = false;
    return;
  }
  if (frameRate > 0) {
    // Frames come on the screen's refreshes, so a frame due within 1 ms of one is taken then; the
    // next is due one interval later (an even pace on average), or one from now after a pause.
    const interval = 1000 / frameRate;
    if (time < due - 1) {
      scope.requestAnimationFrame(tick);
      return;
    }
    due = time - due > interval ? time + interval : due + interval;
  }
  const elapsed = (time - last) / 1000;
  last = time;
  if (api && atlases && input) {
    api.SetElements(input.terrain);
    api.SetViewport(input.scrollX, input.scrollY, input.width, input.height);
    api.SetPointer(input.pointerX, input.pointerY, (input.buttons & 1) !== 0, (input.buttons & 2) !== 0, pressed);
    pressed = false;
    const data = Float64Array.from(api.Frame(elapsed, time / 1000));
    toFrame({ type: "draw", data, rects: input.rects }, [data.buffer]);

    const hits: number[] = [];
    const motions: Record<string, number[]> = {};
    for (const [key, pet] of live) {
      const state = api.GetPetState(pet.id);
      const x = state[0], y = state[1];
      hits.push(x - input.scrollX, y - input.scrollY, HIT_RADIUS[pet.size]);
      motions[key] = Array.from(api.GetPetMotion(pet.id));
    }
    post({ type: "tick", hits, sounds: sound ? api.TakeSounds() : "", motions });
  }
  scope.requestAnimationFrame(tick);
}
