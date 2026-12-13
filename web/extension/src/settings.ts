// The extension's saved settings (in its local storage), shared by the popup
// and the script that starts the Slugcats by itself on every page (auto.ts).
import type { KeyedSlugcat, SlugcatId, SlugcatSize } from "../../site/src/slugcat/engine";

export const CHARACTERS: Array<[SlugcatId, string]> = [
  ["white", "Survivor"], ["yellow", "Monk"], ["red", "Hunter"], ["gourmand", "Gourmand"],
  ["artificer", "Artificer"], ["spearmaster", "Spearmaster"], ["rivulet", "Rivulet"],
  ["saint", "Saint"], ["inv", "Inv"], ["watcher", "Watcher"],
];
export const SIZES: SlugcatSize[] = ["Small", "Normal", "Large"];

export interface Settings {
  slugcats: KeyedSlugcat[];
  collide: boolean;
  /** "Follow across tabs": the Slugcats come along to every page (needs the all-sites permission). */
  follow: boolean;
  /** Sites (hostnames) the Slugcats don't follow you to. */
  excludedSites: string[];
}

export const DEFAULTS: Settings = {
  // One of each character.
  slugcats: CHARACTERS.map(([slugcat], index) => ({ key: `pet-${index + 1}`, slugcat, size: "Normal", pup: false })),
  collide: false,
  follow: false,
  excludedSites: [],
};

/**
 * chrome.storage.local key: the most frames a second the Slugcats are
 * simulated at (the options page's Settings), 0 for max (as many as the
 * screen shows: no more ever reach it). Separate from Settings, which the
 * popup saves whole.
 */
export const FRAME_RATE_KEY = "frameRate";
/** Max (0): as smooth as the screen shows. 60, 30 or a custom rate save CPU on fast (120, 144 Hz) screens. */
export const DEFAULT_FRAME_RATE = 0;
/** Where a custom frame rate starts (as smooth as most screens show). */
export const CUSTOM_FRAME_RATE = 60;
/**
 * The range of a custom frame rate. The simulation takes 40 steps a second
 * and catches up at most 3 a frame, so below about 14 frames a second the
 * Slugcats would fall behind, in slow motion; no screen shows more than 360.
 */
export const MIN_FRAME_RATE = 15;
export const MAX_FRAME_RATE = 360;

/** A frame rate kept within its range (whole frames a second; 0, for max, stays 0). */
export const clampFrameRate = (rate: number): number =>
  rate === 0 ? 0 : Math.round(Math.min(MAX_FRAME_RATE, Math.max(MIN_FRAME_RATE, rate)));

/** A saved frame rate (anything that isn't a number is the default). */
export function readFrameRate(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? clampFrameRate(value) : DEFAULT_FRAME_RATE;
}

/**
 * Whether this script still belongs to the installed extension. After the
 * extension is reloaded, updated or removed, scripts already running in open
 * pages carry on but can't use the extension's APIs anymore ("Extension
 * context invalidated"); they should clean up and stop.
 */
export function extensionAlive(): boolean {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
}

/** The id of the registered content script that follows you across tabs (auto.js). */
export const FOLLOW_SCRIPT_ID = "slugcats-follow";
/** The permission "Follow across tabs" asks for. */
export const ALL_SITES: chrome.permissions.Permissions = { origins: ["<all_urls>"] };

/** A saved Slugcat, if it's well-formed (anything else falls back to the defaults). */
function isSlugcat(value: unknown): value is KeyedSlugcat {
  const pet = value as Partial<KeyedSlugcat> | null;
  return typeof pet === "object" && pet !== null && typeof pet.key === "string"
    && CHARACTERS.some(([id]) => id === pet.slugcat)
    && SIZES.includes(pet.size as SlugcatSize) && typeof pet.pup === "boolean"
    && (pet.skin === undefined || typeof pet.skin === "string");
}

export async function loadSettings(): Promise<Settings> {
  const saved = await chrome.storage.local.get(["slugcats", "collide", "follow", "excludedSites"]);
  return {
    slugcats: Array.isArray(saved.slugcats) && saved.slugcats.every(isSlugcat) ? saved.slugcats : DEFAULTS.slugcats,
    collide: saved.collide === true,
    follow: saved.follow === true,
    excludedSites: Array.isArray(saved.excludedSites)
      ? saved.excludedSites.filter((site): site is string => typeof site === "string")
      : [],
  };
}

export function saveSettings(settings: Settings): Promise<void> {
  const { slugcats, collide, follow, excludedSites } = settings;
  return chrome.storage.local.set({ slugcats, collide, follow, excludedSites });
}

/**
 * "Follow tabs" on or off: registers (or unregisters) auto.js to run on every
 * page that loads from now on. With `openTabs`, also starts it in the tabs
 * that are already open, which a registered script never reaches (it only runs
 * when a page loads); each starts the Slugcats once you look at it.
 */
export async function setFollowScript(on: boolean, openTabs = true): Promise<void> {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [FOLLOW_SCRIPT_ID] });
  if (on && registered.length === 0) {
    await chrome.scripting.registerContentScripts([{
      id: FOLLOW_SCRIPT_ID,
      matches: ["<all_urls>"],
      js: ["auto.js"],
      runAt: "document_idle",
      persistAcrossSessions: true,
    }]);
  } else if (!on && registered.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: [FOLLOW_SCRIPT_ID] });
  }
  if (!on || !openTabs) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(async (tab) => {
    if (tab.id === undefined || !/^(https?|file):/.test(tab.url ?? "")) return;
    // (auto.js does nothing where the Slugcats are already running.)
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["auto.js"] }).catch(() => {});
  }));
}
