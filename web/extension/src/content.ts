// Content script, injected into the current tab by the popup whenever you open
// it or change something (activeTab: it only ever runs on pages you choose),
// or started on every page by auto.ts when "Follow tabs" is on.
//
// The simulation itself runs in an extension iframe laid over the page
// (frame.ts), because many sites' Content Security Policy forbids compiling
// WebAssembly on their pages, extension content scripts included. This script
// does the page's side: it finds the terrain (terrain.ts, plus your terrain
// editor changes from editor.ts), tracks scrolling and the pointer, sends them
// to the frame every frame, picks up Slugcats when you press on one, and plays
// the sound (clicks on the page are what let audio start, so it plays here
// rather than in the frame). It also hands the Slugcats to the next tab you
// look at (handoff.ts).
import { pushRoundTerrain, type KeyedSlugcat, type TerrainElement } from "../../site/src/slugcat/engine";
import type { SlugcatApi } from "../../site/src/slugcat/runtime";
import { SoundPlayer } from "../../site/src/slugcat/sound";
import type { FromFrame, ToFrame } from "./protocol";
import { TerrainEditor, TerrainRules, type ResolvedTerrain } from "./editor";
import { startHandoff } from "./handoff";
import { extensionAlive, loadSettings } from "./settings";
import { findPageTerrain, isRound } from "./terrain";

/**
 * What the popup asks for; it sets this right before injecting the script.
 * The same settings as the website's control panel.
 */
export interface ContentCommand {
  /** "edit" opens the terrain editor (starting the Slugcats first if needed). */
  action: "start" | "stop" | "edit";
  slugcats: KeyedSlugcat[];
  collide: boolean;
  sound: boolean;
}

interface Running {
  apply(command: ContentCommand): void;
  /** Whether sound is on (the popup shows it; it isn't saved, see popup.ts). */
  readonly sound: boolean;
  editTerrain(): void;
  stop(): void;
}

declare global {
  // Injections into the same page share the content script's world, so a
  // second click finds the running Slugcats here.
  var slugcatExtension: Running | undefined;
  var slugcatCommand: ContentCommand | undefined;
}

/** How often to look for terrain again (finding it is the expensive part). */
const TERRAIN_RESCAN_MS = 1000;
/** Room between the hips and a box top when a Slugcat handed over from another tab is put on it (CSS px). */
const HIPS_CLEARANCE = 16;

function start(command: ContentCommand): Running {
  const frameUrl = chrome.runtime.getURL("frame.html");
  const iframe = document.createElement("iframe");
  iframe.src = frameUrl;
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  // color-scheme: light here and in frame.html. Browsers paint an iframe with
  // an opaque background when its color scheme differs from the page's, and a
  // page in dark mode (GitHub) would otherwise hide behind a white frame.
  // !important so the site's own iframe styles can't change any of this.
  iframe.style.cssText = [
    "position:fixed", "inset:0", "width:100vw", "height:100vh", "border:0", "margin:0", "padding:0",
    "background:transparent", "pointer-events:none", "color-scheme:light", "z-index:2147483647",
  ].map((rule) => `${rule} !important`).join(";");
  (document.body ?? document.documentElement).appendChild(iframe);

  const channel = new MessageChannel();
  const port = channel.port1;
  const send = (message: ToFrame) => port.postMessage(message);
  let hits: number[] = [];
  let motions: Record<string, number[]> = {};
  let soundQueue: string[] = [];
  port.onmessage = (event: MessageEvent<FromFrame>) => {
    const message = event.data;
    if (message.type === "error") console.warn(`Slugcats failed to start: ${message.message}`);
    else {
      hits = message.hits;
      motions = message.motions;
      // Keep only the latest few frames' sounds if nothing is playing them.
      if (message.sounds) soundQueue.push(message.sounds);
      if (soundQueue.length > 30) soundQueue.splice(0, soundQueue.length - 30);
    }
  };
  iframe.addEventListener("load", () => {
    iframe.contentWindow?.postMessage({ type: "connect" }, new URL(frameUrl).origin, [channel.port2]);
    // (Sound is switched on in the frame by the SoundPlayer below, once it's ready.)
    send({ type: "slugcats", slugcats: command.slugcats });
    send({ type: "collide", enabled: command.collide });
  }, { once: true });

  // Sound plays here; the frame forwards its sound events in each tick.
  const soundApi = {
    SetSound: (enabled: boolean) => send({ type: "sound", enabled }),
    TakeSounds: () => {
      const events = soundQueue.join("\n");
      soundQueue = [];
      return events;
    },
  } as unknown as SlugcatApi;
  const player = new SoundPlayer(soundApi, chrome.runtime.getURL("slugcat/"));
  const showCharacters = (slugcats: KeyedSlugcat[]) =>
    player.setCharacters(slugcats.map(({ slugcat, pup }) => ({ slugcat, pup })));
  showCharacters(command.slugcats);
  let sound = command.sound;
  player.setEnabled(sound);

  // Terrain: found automatically, with the terrain editor's saved changes for
  // this page on top (editor.ts).
  let nextScan = 0;
  const rescan = () => (nextScan = 0);
  const overrides = new TerrainRules(rescan);
  // (Terrain is looked for once the saved choices are in, so a saved "Hide all" holds from the start.)
  let loaded = false;
  void overrides.load().finally(() => {
    loaded = true;
    rescan();
  });
  const editor = new TerrainEditor(overrides, rescan);

  // Pointer: tracked for the Slugcats' attention, and for picking them up.
  let pointerX = 0, pointerY = 0, buttons = 0, pressed = false, dragging = false, dragged = false;
  const removers: Array<() => void> = [];
  const on = <K extends keyof WindowEventMap>(type: K, listener: (e: WindowEventMap[K]) => void) => {
    window.addEventListener(type, listener, { capture: true });
    removers.push(() => window.removeEventListener(type, listener, { capture: true }));
  };
  const track = (e: PointerEvent) => {
    pointerX = e.clientX;
    pointerY = e.clientY;
    buttons = e.buttons;
    if (editor.active) editor.hover(e.clientX, e.clientY);
  };
  /** While editing, the page doesn't get clicks (no following links, opening menus, …), unless Alt is held. */
  const swallow = (e: Event) => {
    if (!editor.active || editor.owns(e) || (e as MouseEvent).altKey) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    return true;
  };
  on("pointermove", track);
  on("pointerdown", (e) => {
    track(e);
    pressed = true;
    dragged = false;
    if (e.button === 0) {
      // The frame reports where each Slugcat is; a press near one picks it up.
      for (let k = 0; k + 2 < hits.length; k += 3) {
        if (Math.hypot(e.clientX - hits[k], e.clientY - hits[k + 1]) > hits[k + 2]) continue;
        dragging = dragged = true;
        e.preventDefault(); // no text selection or focus change while carrying it
        send({ type: "pointerdown", x: e.clientX, y: e.clientY });
        break;
      }
    }
    swallow(e);
  });
  const release = (e: PointerEvent) => {
    track(e);
    if (dragging) send({ type: "pointerup" });
    dragging = false;
    swallow(e);
  };
  on("pointerup", release);
  on("pointercancel", release);
  on("selectstart", (e) => { if (dragging) e.preventDefault(); });
  for (const type of ["mousedown", "mouseup", "dblclick", "auxclick", "contextmenu"] as const) on(type, swallow);
  on("click", (e) => {
    // A click opens the choices for the box under the pointer (unless it was a Slugcat being carried).
    if (swallow(e) && e.button === 0 && !dragged) editor.click(elements, e.clientX, e.clientY, e.shiftKey);
  });
  on("keydown", (e) => {
    if (!editor.active) return;
    if (e.key === "Escape") editor.escape();
    else if (e.key === "ArrowUp") editor.climb(1);
    else if (e.key === "ArrowDown") editor.climb(-1);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !isEditable(e.target)) editor.undo();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });

  // Every frame: the terrain's positions, scroll and pointer go to the frame.
  const ids = new WeakMap<Element, number>();
  let nextId = 1;
  let elements: TerrainElement[] = [];
  let resolved: ResolvedTerrain = { include: new Set(), exclude: new Set(), applied: 0, hideAutomatic: false };
  let frame = 0;

  // Hand-off between tabs: carry on from where the Slugcats were in the tab you
  // were on, and save where they are when you leave. Taking over also picks up
  // list and Collide changes made in another tab's popup.
  let toPlace: Record<string, number[]> | null = null;
  let scanned = false;
  /**
   * Sends the bodies to place (once this page's terrain has been found): a
   * body that would land inside a box goes on top of it instead of being
   * pushed out (which can fling it), and keeps falling otherwise.
   */
  const flushPlace = () => {
    if (!toPlace || !scanned) return;
    const sx = window.scrollX, sy = window.scrollY;
    const boxes = elements.map(({ element }) => element.getBoundingClientRect());
    for (const motion of Object.values(toPlace)) {
      for (let tries = 0; tries < 4; tries++) {
        const x = motion[2] - sx, y = motion[3] - sy; // the hips, in viewport px
        const box = boxes.find((r) => x >= r.left && x <= r.right && y + HIPS_CLEARANCE > r.top && y < r.bottom);
        if (!box) break;
        const lift = box.top - HIPS_CLEARANCE - y;
        motion[1] += lift; // chest
        motion[3] += lift; // hips
      }
    }
    send({ type: "place", motions: toPlace });
    toPlace = null;
  };
  const stopHandoff = startHandoff(
    () => motions,
    (placed) => {
      toPlace = { ...toPlace, ...placed };
      flushPlace();
    },
    // (Only once the popup has saved a list: until then, this page's own list stands.)
    () => void chrome.storage.local.get("slugcats").then(async ({ slugcats }) => {
      if (slugcats === undefined) return;
      const saved = await loadSettings();
      send({ type: "slugcats", slugcats: saved.slugcats });
      send({ type: "collide", enabled: saved.collide });
      showCharacters(saved.slugcats);
    }).catch(() => {}),
  );

  const stop = () => {
    stopHandoff();
    editor.destroy();
    overrides.destroy();
    cancelAnimationFrame(frame);
    removers.forEach((remove) => remove());
    player.destroy();
    port.close();
    iframe.remove();
  };

  const tick = (time: number) => {
    // The extension was reloaded, updated or removed: this copy is left over
    // in the page, so it clears its overlay away (a new copy may start here).
    if (!extensionAlive()) {
      stop();
      globalThis.slugcatExtension = undefined;
      return;
    }
    if (loaded && time >= nextScan) {
      resolved = overrides.resolve();
      elements = resolved.hideAutomatic
        ? chosenTerrain(resolved.include) // after the editor's "Hide all"
        : findPageTerrain(new Set([iframe, editor.host]), resolved);
      nextScan = time + TERRAIN_RESCAN_MS;
      scanned = true;
      flushPlace();
    }
    const terrain: number[] = [], rects: number[] = [];
    const sx = window.scrollX, sy = window.scrollY;
    // Front to back: elements later in the document paint on top.
    for (let k = elements.length - 1; k >= 0; k--) {
      const r = elements[k].element.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      let id = ids.get(elements[k].element);
      if (id === undefined) ids.set(elements[k].element, (id = nextId++));
      // Round elements (avatars, circular buttons) are walked over their outline.
      if (elements[k].round) pushRoundTerrain(terrain, id, r.left + sx, r.top + sy, r);
      else terrain.push(id, Math.round(r.left + sx), Math.round(r.top + sy), Math.round(r.width), Math.round(r.height));
      rects.push(r.left, r.top, r.width, r.height);
    }
    send({
      type: "input", terrain, rects, scrollX: sx, scrollY: sy,
      width: window.innerWidth, height: window.innerHeight,
      pointerX, pointerY, buttons, pressed,
    });
    pressed = false;
    editor.frame(elements, resolved);
    player.frame();
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  return {
    apply(next) {
      send({ type: "slugcats", slugcats: next.slugcats });
      send({ type: "collide", enabled: next.collide });
      showCharacters(next.slugcats);
      player.setEnabled((sound = next.sound));
    },
    get sound() {
      return sound;
    },
    editTerrain: () => editor.setActive(true),
    stop,
  };
}

/** Whether the target is a text box or other editable thing (where keys belong to the page). */
function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement &&
    (target.isContentEditable || target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && !["button", "checkbox", "radio", "submit", "reset"].includes(target.type)));
}

/** Just these elements (the ones chosen as terrain) as terrain, in document order (later ones paint on top). */
function chosenTerrain(chosen: Set<Element>): TerrainElement[] {
  return [...chosen]
    .filter((element) => element.isConnected)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map((element) => ({ element, round: isRound(getComputedStyle(element), element.getBoundingClientRect()) }));
}

export function run(command: ContentCommand): void {
  const running = globalThis.slugcatExtension;
  if (command.action === "stop") {
    running?.stop();
    globalThis.slugcatExtension = undefined;
  } else {
    // Already here: apply the new settings; otherwise start.
    if (running) running.apply(command);
    else globalThis.slugcatExtension = start(command);
    if (command.action === "edit") globalThis.slugcatExtension?.editTerrain();
  }
}

const command = globalThis.slugcatCommand;
globalThis.slugcatCommand = undefined;
if (command) run(command);
