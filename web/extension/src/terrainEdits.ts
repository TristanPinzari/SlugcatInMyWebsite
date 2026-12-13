// Where the terrain editor's choices live, in the extension's storage: one
// entry per page ("terrain:" + the page's address) and one per site, for
// choices made for the whole site ("terrain:" + the site's origin + SITE_SUFFIX),
// each with when it was last used. Old entries are pruned so pages you never go
// back to don't pile up.

/** Storage keys of terrain edits start with this, followed by origin + path (or origin + SITE_SUFFIX). */
export const TERRAIN_KEY_PREFIX = "terrain:";
/** Ends the storage key of a site's choices (no page address ends like this). */
const SITE_SUFFIX = " (whole site)";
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
  /** When the edits were last applied to the page (ms since 1970). */
  used: number;
}

export const pageKey = (place: Location) => `${TERRAIN_KEY_PREFIX}${place.origin}${place.pathname}`;
export const siteKey = (place: Location) => `${TERRAIN_KEY_PREFIX}${place.origin}${SITE_SUFFIX}`;

/** A stored value as SavedEdits (anything malformed becomes empty). */
export function readEdits(value: unknown): SavedEdits {
  const saved = value as { rules?: unknown; include?: unknown; exclude?: unknown; used?: unknown } | undefined;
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
  return { rules, used: typeof saved?.used === "number" ? saved.used : Date.now() };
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
