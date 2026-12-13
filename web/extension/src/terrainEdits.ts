// Where the terrain editor's choices live, in the extension's storage: one
// entry per page ("terrain:" + the page's address), one per kind of page, for
// choices made for pages like it ("terrain:" + the origin + the address with
// the parts that change between such pages as * + LIKE_SUFFIX), and one per
// site, for choices made for the whole site ("terrain:" + the site's origin +
// SITE_SUFFIX), each with when it was last used. Old entries are pruned so
// pages you never go back to don't pile up.

/** Storage keys of terrain edits start with this, followed by origin + path (or + path pattern + LIKE_SUFFIX, or + SITE_SUFFIX). */
export const TERRAIN_KEY_PREFIX = "terrain:";
/** End the storage keys of a site's choices, and of the choices for pages like one (no page address ends like these). */
const SITE_SUFFIX = " (whole site)";
const LIKE_SUFFIX = " (pages like this)";
/** Forget a page's edits when it hasn't been used for this long. */
const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000; // 60 days
/** And keep at most this many pages (the most recently used). */
const MAX_PAGES = 200;

/** One choice: the boxes a CSS selector finds are terrain or not, whatever the detection thinks. */
export interface TerrainRule {
  selector: string;
  terrain: boolean;
  /** Every box the selector finds ("all like it"), not just the first. */
  all: boolean;
  /** For one box told apart from others like it only by position: the start of its text (selectors.ts boxOf). */
  text?: string;
}

export interface SavedEdits {
  /** In the order they were made: a later choice wins over an earlier one for the same box. */
  rules: TerrainRule[];
  /** The editor's "Hide all": no automatic terrain, only the boxes chosen as terrain. */
  hideAutomatic?: true;
  /** When the edits were last applied to the page (ms since 1970). */
  used: number;
}

export const pageKey = (place: Location) => `${TERRAIN_KEY_PREFIX}${place.origin}${place.pathname}`;
export const siteKey = (place: Location) => `${TERRAIN_KEY_PREFIX}${place.origin}${SITE_SUFFIX}`;
export const likeKey = (place: Location) => `${TERRAIN_KEY_PREFIX}${place.origin}${pathPattern(place.pathname)}${LIKE_SUFFIX}`;

/**
 * Whether a part of an address looks like it changes from page to page of
 * the same kind: an id (with digits: "1yfdod7", "B0C1234XYZ"), or a title made
 * into an address ("slugcats_chrome_extension", "how-to-make-bread"), rather
 * than a fixed name ("comments", "r", "rainworld", "products").
 */
function changesBetweenPages(part: string): boolean {
  return /\d/.test(part) || part.length > 24 || (part.match(/[-_.]/g)?.length ?? 0) >= 2;
}

/**
 * The address of every page like this one: the parts that change between
 * such pages as "*" (in "/r/rainworld/comments/1yfdod7/some_title/", the id
 * and the title). The same as the address if nothing changes.
 */
export function pathPattern(pathname: string): string {
  return pathname.split("/").map((part) => (part && changesBetweenPages(part) ? "*" : part)).join("/");
}

/** A stored value as SavedEdits (anything malformed becomes empty). */
export function readEdits(value: unknown): SavedEdits {
  const saved = value as { rules?: unknown; include?: unknown; exclude?: unknown; hideAutomatic?: unknown; used?: unknown } | undefined;
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : []);
  const rules: TerrainRule[] = Array.isArray(saved?.rules)
    ? saved.rules.filter((rule): rule is TerrainRule =>
      !!rule && typeof rule.selector === "string" && typeof rule.terrain === "boolean")
      .map(({ selector, terrain, all, text }) => ({
        selector, terrain, all: all === true, ...(typeof text === "string" && !all ? { text } : {}),
      }))
    : [
      // (Saved before choices had a scope: one box each, terrain or not.)
      ...strings(saved?.exclude).map((selector) => ({ selector, terrain: false, all: false })),
      ...strings(saved?.include).map((selector) => ({ selector, terrain: true, all: false })),
    ];
  return {
    rules,
    ...(saved?.hideAutomatic === true ? { hideAutomatic: true as const } : {}),
    used: typeof saved?.used === "number" ? saved.used : Date.now(),
  };
}

async function allEdits(): Promise<Array<[string, SavedEdits]>> {
  const everything = await chrome.storage.local.get(null);
  return Object.entries(everything)
    .filter(([key]) => key.startsWith(TERRAIN_KEY_PREFIX))
    .map(([key, value]) => [key, readEdits(value)]);
}

/** Deletes edits not used for 60 days, and all but the 200 most recently used pages and sites. */
export async function pruneTerrainEdits(): Promise<void> {
  const now = Date.now();
  const pages = (await allEdits()).sort((a, b) => b[1].used - a[1].used);
  const stale = pages.filter(([, edits], index) => index >= MAX_PAGES || now - edits.used > MAX_AGE_MS);
  if (stale.length) await chrome.storage.local.remove(stale.map(([key]) => key));
}

/** How many pages (and sites, for whole-site choices) have terrain edits. */
export async function countTerrainEdits(): Promise<number> {
  return (await allEdits()).length;
}

/** Deletes the terrain edits of every page and site. */
export async function clearTerrainEdits(): Promise<void> {
  await chrome.storage.local.remove((await allEdits()).map(([key]) => key));
}
