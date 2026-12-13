// The toolbar popup: the website's control panel (Add Slugcat, Remove all,
// Collide, Sound, and a row per Slugcat with character, size, pup and remove).
// As on the website, the list is what's on the page: opening the popup puts the
// Slugcats on the current tab, and every change applies there straight away.
// Clicking the extension's icon grants activeTab, which lets the popup inject
// into that one tab, so the extension never has access to pages you haven't
// opened it on, unless you turn on "Follow tabs", which asks the browser for
// access to every site and starts the Slugcats on each page by itself (auto.ts).
import type { KeyedSlugcat, SlugcatId, SlugcatSize } from "../../site/src/slugcat/engine";
import type { ContentCommand } from "./content";
import {
  ALL_SITES, CHARACTERS, DEFAULTS, SIZES, loadSettings, saveSettings, setFollowScript,
} from "./settings";
import { listLooks, LOOK_PREFIX, type Look } from "./skins";
import { clearTerrainEdits, countTerrainEdits, pruneTerrainEdits } from "./terrainEdits";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (text: string) => ($<HTMLParagraphElement>("status").textContent = text);

let tabId: number | undefined;
let running = false;

/** Runs a function in the tab's content-script world (activeTab). */
async function inTab<T>(func: (...args: never[]) => T, args: unknown[] = []): Promise<T | undefined> {
  if (tabId === undefined) return undefined;
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: func as () => T,
    args: args as [],
  });
  return result?.result as T | undefined;
}

/** Sends a command to the tab: sets it, then runs content.js (which reads it). */
async function send(command: ContentCommand): Promise<boolean> {
  try {
    await inTab((value: ContentCommand) => {
      (globalThis as unknown as { slugcatCommand: ContentCommand }).slugcatCommand = value;
    }, [command]);
    if (tabId === undefined) return false;
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return true;
  } catch {
    // Browser pages (chrome://, the extension store, …) don't allow it.
    status("Slugcats can't be added to this page.");
    return false;
  }
}

async function main(): Promise<void> {
  const settings = await loadSettings();
  /**
   * Not saved: sound starts off whenever the Slugcats start on a page. After a
   * refresh the browser won't play audio until you click the page, so a saved
   * "On" would just look broken.
   */
  let soundOn = false;
  let nextKey = Math.max(0, ...settings.slugcats.map((pet) => Number(pet.key.split("-")[1]) || 0)) + 1;
  // The Slugcat cap, from the extension's config.json.
  let maxPets = 1000;
  try {
    const config = await (await fetch(chrome.runtime.getURL("slugcat/config.json"))).json();
    if (Number.isInteger(config.maxSlugcats) && config.maxSlugcats >= 1) maxPets = config.maxSlugcats;
  } catch {
    // keep the default
  }

  // "Follow tabs" needs the all-sites permission, which can be taken back in
  // the browser's settings: then it's off. (In Firefox the permission prompt
  // can close the popup before it registers the script, so this also finishes
  // that the next time the popup opens.)
  if (settings.follow && !(await chrome.permissions.contains(ALL_SITES))) {
    settings.follow = false;
    void saveSettings(settings);
  }
  void setFollowScript(settings.follow, false).catch(() => {});

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  let site: string | undefined;
  try {
    site = await inTab(() => location.hostname);
    // Already on this page? Then show its sound setting.
    const pageSound = await inTab(() =>
      (globalThis as unknown as { slugcatExtension?: { sound: boolean } }).slugcatExtension?.sound ?? null);
    running = typeof pageSound === "boolean";
    if (running) soundOn = pageSound === true;
  } catch {
    running = false;
  }
  const hidden = () => site !== undefined && settings.excludedSites.includes(site);

  const command = (action: ContentCommand["action"]): ContentCommand =>
    ({ action, slugcats: settings.slugcats, collide: settings.collide, sound: soundOn });

  /** Puts the list on the page (or takes them all off when it's empty or the site is hidden). */
  const apply = async () => {
    if (settings.slugcats.length === 0 || hidden()) {
      if (running && (await send(command("stop")))) running = false;
    } else if (await send(command("start"))) {
      running = true;
    }
  };

  /**
   * Saves the settings and applies them to the page (after saving: the page
   * also reads them from storage when it takes over from another tab).
   */
  const changed = () => {
    void saveSettings(settings).then(apply);
    render();
  };

  const add = $<HTMLButtonElement>("add");
  const removeAll = $<HTMLButtonElement>("removeAll");
  const collide = $<HTMLButtonElement>("collide");
  const sound = $<HTMLButtonElement>("sound");
  const follow = $<HTMLButtonElement>("follow");
  const thisSite = $<HTMLButtonElement>("thisSite");
  const list = $<HTMLDivElement>("list");
  const edit = $<HTMLButtonElement>("edit");
  const clearTerrain = $<HTMLButtonElement>("clearTerrain");
  const skinsButton = $<HTMLButtonElement>("skins");
  const controls = document.querySelector<HTMLDivElement>(".controls")!;
  // The looks made on the options page (skins.ts), to choose from per Slugcat.
  let looks: Look[] = [];
  skinsButton.addEventListener("click", () => {
    // (Falls back to opening the page directly, e.g. while the browser still
    // has an older manifest loaded: unpacked extensions only reread it on reload.)
    chrome.runtime.openOptionsPage().catch(() => chrome.tabs.create({ url: chrome.runtime.getURL("options.html") }));
  });

  add.addEventListener("click", () => {
    // A new Slugcat copies the last one's settings, so "same kind" is one click.
    const last = settings.slugcats.at(-1) ?? DEFAULTS.slugcats[0];
    settings.slugcats = [...settings.slugcats, { ...last, key: `pet-${nextKey++}` }];
    changed();
  });
  removeAll.addEventListener("click", () => {
    settings.slugcats = [];
    changed();
  });
  collide.addEventListener("click", () => {
    settings.collide = !settings.collide;
    changed();
  });
  sound.addEventListener("click", () => {
    soundOn = !soundOn;
    changed();
  });
  follow.addEventListener("click", async () => {
    if (!settings.follow) {
      // The browser's own prompt. It must be the first thing the click does
      // (it only works in direct response to one); declined, nothing changes.
      if (!(await chrome.permissions.request(ALL_SITES))) return;
      settings.follow = true;
      await saveSettings(settings);
      await setFollowScript(true);
    } else {
      // Off: stop starting on every page, and give the permission back.
      settings.follow = false;
      await saveSettings(settings);
      await setFollowScript(false);
      await chrome.permissions.remove(ALL_SITES);
    }
    render();
  });
  thisSite.addEventListener("click", () => {
    if (site === undefined) return;
    settings.excludedSites = hidden()
      ? settings.excludedSites.filter((s) => s !== site)
      : [...settings.excludedSites, site];
    changed();
  });

  edit.addEventListener("click", async () => {
    // The popup closes when you click the page anyway; the editor has its own bar there.
    if (await send(command("edit"))) window.close();
  });

  // Terrain edits: forget pages not used in a while, and offer to clear the rest.
  const showTerrainEdits = async () => {
    const pages = await countTerrainEdits();
    clearTerrain.textContent = `Clear terrain (${pages})`;
    clearTerrain.title = `Forget your terrain choices on ${pages === 1 ? "1 page or site" : `all ${pages} pages and sites`}`;
    clearTerrain.disabled = pages === 0;
  };
  clearTerrain.addEventListener("click", async () => {
    await clearTerrainEdits();
    await showTerrainEdits();
  });
  void pruneTerrainEdits().then(showTerrainEdits);

  const update = (key: string, change: Partial<KeyedSlugcat>) => {
    settings.slugcats = settings.slugcats.map((pet) => (pet.key === key ? { ...pet, ...change } : pet));
    changed();
  };

  function render(): void {
    const dressing = looks.length > 0;
    controls.classList.toggle("withLooks", dressing);
    add.disabled = settings.slugcats.length >= maxPets;
    add.textContent = settings.slugcats.length >= maxPets ? `Maximum ${maxPets} Slugcats` : "Add Slugcat";
    removeAll.textContent = `Remove all (${settings.slugcats.length})`;
    collide.textContent = `Collide: ${settings.collide ? "On" : "Off"}`;
    collide.setAttribute("aria-pressed", String(settings.collide));
    sound.textContent = `Sound: ${soundOn ? "On" : "Off"}`;
    sound.setAttribute("aria-pressed", String(soundOn));
    follow.textContent = `Follow tabs: ${settings.follow ? "On" : "Off"}`;
    follow.setAttribute("aria-pressed", String(settings.follow));
    thisSite.textContent = `This site: ${hidden() ? "Hidden" : "Shown"}`;
    thisSite.setAttribute("aria-pressed", String(!hidden()));
    thisSite.disabled = site === undefined;

    list.replaceChildren(...settings.slugcats.map((pet, index) => {
      const row = document.createElement("div");
      row.className = "petRow";

      const number = document.createElement("span");
      number.className = "petNumber";
      number.textContent = String(index + 1);

      const character = document.createElement("select");
      character.setAttribute("aria-label", "Character");
      for (const [id, name] of CHARACTERS) character.add(new Option(name, id, false, id === pet.slugcat));
      character.addEventListener("change", () => update(pet.key, { slugcat: character.value as SlugcatId }));

      const size = document.createElement("select");
      size.setAttribute("aria-label", "Size");
      for (const s of SIZES) size.add(new Option(s, s, false, s === pet.size));
      size.addEventListener("change", () => update(pet.key, { size: size.value as SlugcatSize }));

      const pupLabel = document.createElement("label");
      pupLabel.title = "Slugpup look";
      const pup = document.createElement("input");
      pup.type = "checkbox";
      pup.checked = pet.pup;
      pup.addEventListener("change", () => update(pet.key, { pup: pup.checked }));
      pupLabel.append(pup, " Pup");

      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove Slugcat ${index + 1}`);
      remove.addEventListener("click", () => {
        settings.slugcats = settings.slugcats.filter((p) => p.key !== pet.key);
        changed();
      });

      row.append(number, character, size);
      if (dressing) {
        // Its look: the game's (Default), or one of the looks made on the options page.
        const choice = document.createElement("select");
        choice.setAttribute("aria-label", "Look");
        choice.add(new Option("Default", "", false, !pet.skin));
        for (const look of looks) choice.add(new Option(look.name, LOOK_PREFIX + look.id, false, LOOK_PREFIX + look.id === pet.skin));
        choice.addEventListener("change", () => update(pet.key, { skin: choice.value || undefined }));
        row.append(choice);
      }
      row.append(pupLabel, remove);
      return row;
    }));
  }

  looks = await listLooks().catch(() => []);
  render();
  void apply(); // opening the popup puts the list on the page (unless the site is hidden)
}

void main();
