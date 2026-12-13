// The options page (chrome://extensions -> Details -> Extension options, or
// the popup's "Settings & customization" button): settings (the Slugcats'
// frame rate); add Dress My Slugcat skins from a folder, see and remove them;
// and make looks, as in DMS: per body part, the skin it's drawn from and its
// color, and the tail's shape; or import them from DMS's own saved
// customizations (dmsImport.ts), or share them as codes. Editing a look shows
// a Slugcat wearing it beside the editor (preview.ts). Choosing a look per
// Slugcat is in the popup.
import type { SlugcatId, SlugcatSize } from "../../site/src/slugcat/engine";
import { dmsLookCharacter, looksFromDms } from "./dmsImport";
import { createPreview, type Preview } from "./preview";
import {
  CHARACTERS, clampFrameRate, DEFAULT_FRAME_RATE, FRAME_RATE_KEY, loadSettings, MAX_FRAME_RATE, MIN_FRAME_RATE, readFrameRate, SIZES,
} from "./settings";
import {
  clampTail, COLOR_PARTS, EMPTY_SKIN, listLooks, listSkins, LOOK_PREFIX, lookFromCode, lookToCode, partName, PART_IDS, readSkinFolder,
  removeSkin, saveLooks, saveSkins, TAIL_DEFAULT, TAIL_RANGES, type Look, type StoredSkin, type TailShape,
} from "./skins";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const picker = $<HTMLInputElement>("picker");
const list = $<HTMLUListElement>("list");
const empty = $<HTMLParagraphElement>("empty");
const removeAll = $<HTMLButtonElement>("removeAll");
const status = (text: string) => ($<HTMLParagraphElement>("status").textContent = text);
const lookStatus = (text: string) => ($<HTMLParagraphElement>("lookStatus").textContent = text);
const lookList = $<HTMLUListElement>("looks");
const noLooks = $<HTMLParagraphElement>("noLooks");
const newLook = $<HTMLButtonElement>("newLook");
const editor = $<HTMLElement>("editor");
const importer = $<HTMLInputElement>("importer");
const importButton = $<HTMLButtonElement>("importDms");
const reimportButton = $<HTMLButtonElement>("reimportDms");
const previewCharacter = $<HTMLSelectElement>("previewCharacter");
const previewSize = $<HTMLSelectElement>("previewSize");
const previewPup = $<HTMLButtonElement>("previewPup");
const previewStill = $<HTMLButtonElement>("previewStill");
const previewTPose = $<HTMLButtonElement>("previewTPose");
const fields = $<HTMLDivElement>("editorFields");
const frameRateCustom = $<HTMLInputElement>("frameRateCustom");
const frameRateUnit = $<HTMLSpanElement>("frameRateUnit");

let skins: StoredSkin[] = [];
let looks: Look[] = [];
// The look being edited (its id), if any, and how it was before (for Cancel;
// null for a new look, which Cancel removes).
let editing: string | null = null;
let beforeEditing: Look | null = null;

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
};
const button = (text: string, label: string, onClick: () => void) => {
  const b = element("button", text);
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
};

/** "#rrggbb" from what someone types or pastes ("#FF8040", "ff8040", "#f84"), or null. */
function hexColor(text: string): string | null {
  const m = /^\s*#?([0-9a-f]{6}|[0-9a-f]{3})\s*$/i.exec(text);
  if (!m) return null;
  const digits = m[1].length === 3 ? [...m[1]].map((d) => d + d).join("") : m[1];
  return `#${digits.toLowerCase()}`;
}

/**
 * A box to type or paste a color's hex code into, beside a color swatch (an
 * <input type="color">): a valid code sets the swatch and calls `onColor`; a
 * typo is outlined, and leaving the box puts back the swatch's color.
 */
function hexBox(swatch: HTMLInputElement, what: string, onColor: (value: string) => void): HTMLInputElement {
  const hex = element("input");
  hex.type = "text";
  hex.className = "hex";
  hex.value = swatch.value;
  hex.maxLength = 7;
  hex.spellcheck = false;
  hex.setAttribute("aria-label", `Hex color for ${what}`);
  hex.addEventListener("input", () => {
    const value = hexColor(hex.value);
    hex.classList.toggle("invalid", !value);
    if (!value) return;
    swatch.value = value;
    onColor(value);
  });
  hex.addEventListener("blur", () => {
    hex.value = swatch.value;
    hex.classList.remove("invalid");
  });
  return hex;
}

// --- Dropdowns that show what's hovered ---

interface DropdownChoice {
  value: string;
  label: string;
}
/** The open dropdown's close (one at a time). */
let closeOpenDropdown: (() => void) | null = null;

/** Lists longer than this get a search box at the top. */
const SEARCH_FROM = 8;

/**
 * A dropdown like <select>, except that pointing at an option (or moving to it
 * with the arrow keys) calls onTry with it, and leaving the list or closing it
 * calls onTry(null): browsers don't tell a page which option of an open
 * <select> the pointer is over. Clicking or Enter picks it (onPick); Esc
 * closes. Long lists open with a search box to narrow them by typing.
 * `placeholder`: shown instead of the value (a dropdown of actions).
 */
function dropdown(
  label: string, choices: DropdownChoice[], value: string, placeholder: string | null,
  onTry: (value: string | null) => void, onPick: (value: string) => void,
): HTMLElement {
  const box = element("div");
  box.className = "dropdown";
  const shown = element("button");
  shown.type = "button";
  shown.className = "dropdownButton";
  shown.disabled = choices.length === 0;
  shown.setAttribute("aria-label", label);
  shown.setAttribute("aria-haspopup", "listbox");
  shown.setAttribute("aria-expanded", "false");
  const panel = element("div");
  panel.className = "dropdownPanel";
  panel.hidden = true;
  const list = element("ul");
  list.className = "dropdownList";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", label);
  const search = choices.length > SEARCH_FROM ? element("input") : null;
  const none = element("p", "No matches");
  none.className = "dropdownNone";
  none.hidden = true;

  let active = -1;
  const showValue = () => {
    shown.textContent = placeholder ?? choices.find((c) => c.value === value)?.label ?? "";
    items.forEach((item, i) => item.setAttribute("aria-selected", String(placeholder === null && choices[i].value === value)));
  };
  /** The options the search leaves, in order. */
  const visible = () => items.flatMap((item, i) => (item.hidden ? [] : [i]));
  const highlight = (i: number) => {
    items[active]?.classList.remove("active");
    active = i;
    items[i]?.classList.add("active");
    items[i]?.scrollIntoView({ block: "nearest" });
    onTry(choices[i]?.value ?? null);
  };
  const outside = (e: Event) => {
    if (!box.contains(e.target as Node)) close();
  };
  const close = (revert = true) => {
    if (panel.hidden) return;
    const hadFocus = panel.contains(document.activeElement);
    panel.hidden = true;
    shown.setAttribute("aria-expanded", "false");
    items[active]?.classList.remove("active");
    active = -1;
    if (closeOpenDropdown === close) closeOpenDropdown = null;
    document.removeEventListener("pointerdown", outside, true);
    if (hadFocus) shown.focus();
    if (revert) onTry(null);
  };
  const open = () => {
    if (!panel.hidden) return;
    closeOpenDropdown?.();
    closeOpenDropdown = close;
    if (search) {
      search.value = "";
      filter();
    }
    panel.hidden = false;
    shown.setAttribute("aria-expanded", "true");
    items[Math.max(0, choices.findIndex((c) => c.value === value))]?.scrollIntoView({ block: "nearest" });
    document.addEventListener("pointerdown", outside, true);
    search?.focus();
  };
  const pick = (i: number) => {
    close(false);
    if (placeholder === null) value = choices[i].value;
    showValue();
    onPick(choices[i].value);
  };
  /** Shows only the options whose name has every word typed in the search box. */
  const filter = () => {
    const words = (search?.value ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    items.forEach((item, i) => (item.hidden = !words.every((w) => choices[i].label.toLowerCase().includes(w))));
    none.hidden = visible().length > 0;
    if (active >= 0 && items[active].hidden) {
      items[active].classList.remove("active");
      active = -1;
      onTry(null);
    }
  };

  const items = choices.map((choice, i) => {
    const item = element("li", choice.label);
    item.setAttribute("role", "option");
    item.title = choice.label;
    item.addEventListener("pointerenter", () => highlight(i));
    item.addEventListener("pointerdown", (e) => e.preventDefault()); // (the focus stays where it is)
    item.addEventListener("click", () => pick(i));
    return item;
  });
  list.append(...items);
  list.addEventListener("pointerleave", () => {
    items[active]?.classList.remove("active");
    active = -1;
    onTry(null);
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      open();
      const order = visible();
      if (order.length === 0) return;
      const at = order.indexOf(active >= 0 ? active : placeholder === null ? choices.findIndex((c) => c.value === value) : -1);
      const next = e.key === "ArrowDown" ? Math.min(order.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
      highlight(order[next]);
    } else if (e.key === "Enter" && !panel.hidden) {
      e.preventDefault();
      const order = visible();
      // (Enter in the search box picks the highlighted option, or the only match.)
      if (active >= 0) pick(active);
      else if (order.length === 1) pick(order[0]);
    } else if (e.key === "Escape" && !panel.hidden) {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      close();
    }
  };
  shown.addEventListener("click", () => (panel.hidden ? open() : close()));
  shown.addEventListener("keydown", onKey);
  if (search) {
    search.type = "search";
    search.className = "dropdownSearch";
    search.placeholder = "Search…";
    search.setAttribute("aria-label", `Search: ${label}`);
    search.addEventListener("input", filter);
    search.addEventListener("keydown", onKey);
    panel.append(search);
  }
  panel.append(list, none);
  showValue();
  box.append(shown, panel);
  return box;
}

/** A copy of a look with these parts drawn from a skin ("": the game's), to try on. */
function withParts(look: Look, parts: string[], skin: string): Look {
  const copy = structuredClone(look);
  for (const part of parts) {
    const { color } = copy.parts[part] ?? {};
    copy.parts[part] = { ...(skin ? { skin } : {}), ...(color ? { color } : {}) };
  }
  return copy;
}

/**
 * What the dresser's Slugcat wears: `look` to try it on, or null for the look
 * being edited as it is now. While editing, the Slugcat follows the editor
 * rather than the saved looks, so a change shows at once.
 */
function tryOn(look: Look | null): void {
  preview?.tryLook(look ?? looks.find((l) => l.id === editing) ?? null);
}

// --- Skins ---

// Search: only the skins whose name, author or parts have every word typed.
const skinSearch = $<HTMLInputElement>("skinSearch");
skinSearch.addEventListener("input", () => renderSkins());

function renderSkins(): void {
  empty.hidden = skins.length > 0;
  removeAll.disabled = skins.length === 0;
  skinSearch.hidden = skins.length === 0;
  const words = skinSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = skins.filter((skin) => {
    const text = [skin.name, skin.author, ...skin.parts.map(partName)].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  $<HTMLParagraphElement>("noMatches").hidden = skins.length === 0 || matching.length > 0;
  list.replaceChildren(...matching.map((skin) => {
    const item = element("li");
    const text = element("div");
    const details = element("span", [
      skin.author && `by ${skin.author}`,
      skin.parts.map(partName).join(", "),
    ].filter(Boolean).join(" · "));
    text.append(element("strong", skin.name), details);
    item.append(text, button("Remove", `Remove ${skin.name}`, async () => {
      await removeSkin(skin.id);
      status(`Removed ${skin.name}.`);
      await reload();
    }));
    return item;
  }));
}

picker.addEventListener("change", async () => {
  const files = [...(picker.files ?? [])];
  picker.value = ""; // (so picking the same folder again works)
  if (files.length === 0) return;
  status("Reading…");
  try {
    const { skins: added, notes } = await readSkinFolder(files);
    if (added.length > 0) await saveSkins(added);
    const text = added.length === 0 ? "" : added.length === 1
      ? `Added ${added[0].name}. Use its parts in a look above.`
      : `Added ${added.length} skins. Use their parts in looks above.`;
    status([text, ...notes].filter(Boolean).join("\n"));
  } catch (error) {
    status(`Couldn't add the skins: ${error instanceof Error ? error.message : String(error)}`);
  }
  await reload();
});

removeAll.addEventListener("click", async () => {
  await removeSkin(null);
  status("Removed all skins.");
  await reload();
});

// --- Looks ---

/** A look's changes for people: "head from Shirt · body colored · ..." */
function describe(look: Look): string {
  const parts = Object.entries(look.parts).flatMap(([part, { skin, color }]) => {
    const from = skin && skins.find((s) => s.id === skin);
    const source = skin === EMPTY_SKIN ? "hidden" : from ? `from ${from.name}` : skin ? "from a skin not added" : "";
    const bits = [source, color ? "colored" : ""].filter(Boolean);
    return bits.length ? [`${partName(part)} ${bits.join(", ")}`] : [];
  });
  if (look.tail) parts.push(`${look.tail.length}-segment tail`);
  if (look.asymmetricTail) parts.push("asymmetric tail");
  return parts.join(" · ") || "Default (nothing changed yet)";
}

function renderLooks(): void {
  // (The look being edited is in the editor, not listed twice.)
  const listed = looks.filter((look) => look.id !== editing);
  noLooks.hidden = looks.length > 0;
  lookList.replaceChildren(...listed.map((look) => {
    const item = element("li");
    const text = element("div");
    text.append(element("strong", look.name), element("span", describe(look)));
    const actions = element("div");
    actions.className = "rowActions";
    actions.append(
      button("Edit", `Edit ${look.name}`, async () => {
        await leaveEditor();
        edit(look.id);
      }),
      button("Duplicate", `Duplicate ${look.name}`, async () => {
        await leaveEditor();
        const copy: Look = { ...structuredClone(look), id: crypto.randomUUID(), name: `${look.name} copy` };
        looks.push(copy);
        await saveLooks(looks);
        edit(copy.id, true); // (Cancel discards the copy)
      }),
      button("Share", `Copy a code for ${look.name}`, async () => {
        await navigator.clipboard.writeText(lookToCode(look));
        lookStatus(`Copied ${look.name}'s look code. Paste it anywhere: with the same skins added, anyone can add it with Add from code….`);
      }),
      button("Remove", `Remove ${look.name}`, async () => {
        looks = looks.filter((l) => l.id !== look.id);
        await saveLooks(looks);
        lookStatus(`Removed ${look.name}.`);
        render();
      }),
    );
    item.append(text, actions);
    return item;
  }));
}

/** A note on the skins these looks use that aren't added yet ("" if none). */
function missingSkins(added: Look[]): string {
  const missing = new Set(added.flatMap((look) => Object.values(look.parts)
    .map((p) => p.skin).filter((id): id is string => !!id && id !== EMPTY_SKIN && !skins.some((s) => s.id === id))));
  if (missing.size === 0) return "";
  return `${missing.size} of the skins ${added.length === 1 ? "it uses" : "they use"} ${missing.size === 1 ? "isn't" : "aren't"} ` +
    `added yet (${[...missing].join(", ")}): add their folders under Skins below, and the looks pick them up.`;
}

// Adding a look from a code someone shared (Share copies one).
const codeRow = $<HTMLDivElement>("codeRow");
const codeInput = $<HTMLInputElement>("codeInput");
$<HTMLButtonElement>("addCode").addEventListener("click", () => {
  codeRow.hidden = !codeRow.hidden;
  if (!codeRow.hidden) codeInput.focus();
});
$<HTMLButtonElement>("cancelCode").addEventListener("click", () => {
  codeInput.value = "";
  codeRow.hidden = true;
});
const addFromCode = async () => {
  const look = lookFromCode(codeInput.value);
  if (!look) {
    lookStatus("That isn't a look code: use Share on a look to copy one.");
    return;
  }
  if (looks.some((l) => l.name === look.name)) look.name = `${look.name} (added)`;
  looks.push(look);
  await saveLooks(looks);
  codeInput.value = "";
  codeRow.hidden = true;
  lookStatus([`Added ${look.name}.`, missingSkins([look])].filter(Boolean).join("\n"));
  await reload();
};
$<HTMLButtonElement>("confirmCode").addEventListener("click", () => void addFromCode());
codeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") void addFromCode();
  if (e.key === "Escape") $<HTMLButtonElement>("cancelCode").click();
});

// Importing DMS's customization.dat: one look per character it dressed
// (importing again updates them).
async function importDms(file: File): Promise<void> {
  try {
    const imported = looksFromDms(new Uint8Array(await file.arrayBuffer()));
    if (imported.length === 0) {
      lookStatus("Nothing to import: no character in that file has a changed look.");
      return;
    }
    looks = [...looks.filter((l) => !imported.some((i) => i.id === l.id)), ...imported];
    await saveLooks(looks);
    lookStatus([
      `Imported ${imported.length === 1 ? "a look" : `${imported.length} looks`}: ${imported.map((l) => l.name).join(", ")}.`,
      missingSkins(imported),
    ].filter(Boolean).join("\n"));
  } catch (error) {
    lookStatus(`Couldn't import that file: ${error instanceof Error ? error.message : String(error)}`);
  }
  await reload();
}

// Picking the file. A page can't open the file dialog at a given path or read
// a file it wasn't given, so: in Chrome, Edge and Opera, the file picked is
// remembered (the extension's database keeps its handle), the dialog opens in
// its folder next time, and "Import again" reads it with no dialog (the
// browser asks once to allow it). Firefox has only the plain file input.
interface DmsFileHandle {
  name: string;
  getFile(): Promise<File>;
  queryPermission?(options: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "read" }): Promise<PermissionState>;
}
type OpenFilePicker = (options: {
  id?: string;
  startIn?: DmsFileHandle | "documents";
  multiple?: boolean;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<DmsFileHandle[]>;
const openFilePicker = (window as unknown as { showOpenFilePicker?: OpenFilePicker }).showOpenFilePicker?.bind(window);

/** The remembered customization.dat handle, in its own small database. */
function handleStore<T>(work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("slugcat-dms", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("handles");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("handles", "readwrite");
      const request = work(tx.objectStore("handles"));
      tx.oncomplete = () => { db.close(); resolve(request ? request.result : undefined); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}
const savedDmsFile = () => handleStore<DmsFileHandle>((store) => store.get("customization")).catch(() => undefined);
const saveDmsFile = (handle: DmsFileHandle) => handleStore((store) => { store.put(handle, "customization"); });

importer.addEventListener("change", async () => {
  const file = importer.files?.[0];
  importer.value = "";
  if (file) await importDms(file);
});
importButton.addEventListener("click", async () => {
  if (!openFilePicker) return importer.click();
  let handle: DmsFileHandle;
  try {
    [handle] = await openFilePicker({
      id: "dms-customization",
      startIn: (await savedDmsFile()) ?? "documents",
      multiple: false,
      types: [{ description: "Dress My Slugcat's customization.dat", accept: { "application/octet-stream": [".dat"] } }],
    });
  } catch {
    return; // (closed without picking)
  }
  await saveDmsFile(handle).catch(() => {});
  reimportButton.hidden = false;
  await importDms(await handle.getFile());
});
reimportButton.addEventListener("click", async () => {
  const handle = await savedDmsFile();
  if (!handle) return;
  const allowed = (await handle.queryPermission?.({ mode: "read" })) === "granted" ||
    (await handle.requestPermission?.({ mode: "read" })) === "granted";
  if (!allowed) {
    lookStatus(`Not allowed to read ${handle.name}: import it with the button instead.`);
    return;
  }
  try {
    await importDms(await handle.getFile());
  } catch {
    lookStatus(`Couldn't read ${handle.name} again (moved or deleted?): import it with the button instead.`);
  }
});
void savedDmsFile().then((handle) => (reimportButton.hidden = !openFilePicker || !handle));

// Where things are differs between Windows and Mac: only the user's system's
// paths show (the data-os parts; Windows's on anything else).
const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
  ?? navigator.platform;
const os = /mac/i.test(platform) ? "mac" : "windows";
for (const part of document.querySelectorAll<HTMLElement>("[data-os]")) part.hidden = part.dataset.os !== os;

// "Copy path" buttons: copy their data-copy path, and say so in their data-status line.
for (const copy of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
  copy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(copy.dataset.copy ?? "");
    $<HTMLParagraphElement>(copy.dataset.status ?? "status").textContent = os === "mac"
      ? "Copied. In the file picker, press Cmd+Shift+G, paste it and press Return."
      : "Copied. In the file picker, paste it into the address bar and press Enter.";
  });
}

newLook.addEventListener("click", async () => {
  await leaveEditor();
  const look: Look = { id: crypto.randomUUID(), name: `Look ${looks.length + 1}`, parts: {} };
  looks.push(look);
  await saveLooks(looks);
  edit(look.id, true);
});

// Saves a little after the last change: color pickers send many while dragging.
// (The dresser's Slugcat is given the change straight away.)
let saveTimer = 0;
function saveSoon(): void {
  tryOn(null);
  updateEditorActions();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    void saveLooks(looks);
    renderLooks();
  }, 120);
}

/** Saves a change still waiting in saveSoon now (before the looks are read again). */
async function savePending(): Promise<void> {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  await saveLooks(looks);
}

/**
 * Opens the editor on a look (null: closes it). Changes are saved as they're
 * made, so open pages and the Slugcat beside the editor show them; Cancel
 * (finishEditing) puts the look back.
 */
function edit(id: string | null, isNew = false): void {
  closeOpenDropdown?.();
  editing = id;
  const look = looks.find((l) => l.id === id);
  beforeEditing = look && !isNew ? structuredClone(look) : null;
  render();
  showPreview();
  tryOn(null);
  if (id) {
    editor.scrollIntoView({ behavior: "smooth", block: "nearest" });
    // Show it on the character it's for (parts without a color take the character's).
    void characterFor(id).then((character) => {
      if (!character || editing !== id || previewCharacter.value === character) return;
      previewCharacter.value = character;
      showPreview();
    });
  }
}

/**
 * The character to show a look on in the dresser: one of the popup's Slugcats
 * wearing it, else the one a DMS import made it for (else none: the dresser
 * keeps the character it has).
 */
async function characterFor(id: string): Promise<SlugcatId | undefined> {
  const slugcats = (await loadSettings().catch(() => null))?.slugcats ?? [];
  return slugcats.find((pet) => pet.skin === LOOK_PREFIX + id)?.slugcat ?? dmsLookCharacter(id);
}

/** Whether two values hold the same data, whatever order their keys are in. */
function sameJson(a: unknown, b: unknown): boolean {
  const sorted = (_key: string, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => x.localeCompare(y)))
    : value;
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

// The editor's Undo changes and Reset to default buttons, greyed out when
// they'd change nothing.
let undoButton: HTMLButtonElement | null = null;
let resetButton: HTMLButtonElement | null = null;
function updateEditorActions(): void {
  const look = looks.find((l) => l.id === editing);
  if (!look || !undoButton || !resetButton) return;
  const before = beforeEditing ?? { id: look.id, name: look.name, parts: {} };
  undoButton.disabled = sameJson(look, before);
  resetButton.disabled = Object.keys(look.parts).length === 0 && !look.tail && !look.asymmetricTail;
}

/** Save keeps the changes; Cancel puts the look back as it was (or removes a new one). */
/** Before editing another look (or a new one): the one being edited is cancelled, as with Cancel. */
async function leaveEditor(): Promise<void> {
  if (editing) await finishEditing(false);
}

async function finishEditing(keep: boolean): Promise<void> {
  if (editing && !keep) {
    const before = beforeEditing;
    looks = before ? looks.map((l) => (l.id === editing ? before : l)) : looks.filter((l) => l.id !== editing);
  }
  clearTimeout(saveTimer);
  saveTimer = 0;
  await saveLooks(looks);
  edit(null);
}

function renderEditor(): void {
  const look = looks.find((l) => l.id === editing);
  editor.hidden = !look;
  if (!look) {
    fields.replaceChildren();
    return;
  }

  // Name
  const name = element("input");
  name.type = "text";
  name.value = look.name;
  name.maxLength = 60;
  name.setAttribute("aria-label", "Look name");
  name.addEventListener("input", () => {
    look.name = name.value.trim() || "Look";
    saveSoon();
  });
  const head = element("div");
  head.className = "editorHead";
  const save = button("Save", "Save the look", () => void finishEditing(true));
  const cancel = button("Cancel", "Cancel the changes", () => void finishEditing(false));
  head.append(name, save, cancel);

  // Start from a skin: every part it has (hovering one shows it on the dresser's Slugcat).
  const skinParts = (id: string) => skins.find((s) => s.id === id)?.parts ?? [];
  const fill = dropdown("Use a skin for every part it has", skins.map((s) => ({ value: s.id, label: s.name })), "",
    "Use a skin for every part it has…",
    (value) => tryOn(value === null ? null : withParts(look, skinParts(value), value)),
    (value) => {
      for (const part of skinParts(value)) look.parts[part] = { ...look.parts[part], skin: value };
      saveSoon();
      renderEditor();
    });
  fill.classList.add("fill");

  // One color for every part but the face (the eyes), usually as a start.
  const colorAll = element("div");
  colorAll.className = "color colorAll";
  const allColor = element("input");
  allColor.type = "color";
  allColor.value = look.parts.BODY?.color ?? "#ffffff";
  allColor.setAttribute("aria-label", "Color for every part");
  const allHex = hexBox(allColor, "every part", () => {});
  allColor.addEventListener("input", () => (allHex.value = allColor.value));
  const apply = button("Apply", "Color every part but the face", () => {
    for (const part of COLOR_PARTS) {
      if (part !== "FACE") look.parts[part] = { ...look.parts[part], color: allColor.value };
    }
    saveSoon();
    renderEditor();
  });
  apply.classList.add("small");
  colorAll.append(element("span", "Color every part"), allColor, allHex, apply);

  // Parts: the main ones, and any other a skin has.
  const table = element("div");
  table.className = "parts";
  for (const heading of ["Part", "Skin", "Color"]) {
    const cell = element("span", heading);
    cell.className = "partsHeading";
    table.append(cell);
  }
  const shown = PART_IDS.filter((part) => COLOR_PARTS.includes(part) || skins.some((s) => s.parts.includes(part)));
  for (const part of shown) {
    const choice = look.parts[part] ?? {};
    const set = (next: { skin?: string; color?: string }) => {
      const merged = { ...look.parts[part], ...next };
      if (!merged.skin) delete merged.skin;
      if (!merged.color) delete merged.color;
      if (merged.skin || merged.color) look.parts[part] = merged;
      else delete look.parts[part];
      saveSoon();
    };

    const label = element("span", partName(part));
    label.className = "partName";

    // Its skin: hovering an option shows it on the dresser's Slugcat.
    const sources: DropdownChoice[] = [
      { value: "", label: "Default" },
      ...skins.filter((s) => s.parts.includes(part)).map((s) => ({ value: s.id, label: s.name })),
      { value: EMPTY_SKIN, label: "Hidden" },
    ];
    if (choice.skin && !sources.some((s) => s.value === choice.skin))
      sources.push({ value: choice.skin, label: `(not added: ${choice.skin})` });
    const source = dropdown(`Skin for the ${partName(part)}`, sources, choice.skin ?? "", null,
      (value) => tryOn(value === null ? null : withParts(look, [part], value)),
      (value) => set({ skin: value || undefined }));

    // Its color: the checkbox turns it on or off; picking a color or typing
    // (or pasting) a hex code turns it on.
    const colorCell = element("div");
    colorCell.className = "color";
    if (COLOR_PARTS.includes(part)) {
      const name = partName(part);
      const on = element("input");
      on.type = "checkbox";
      on.checked = !!choice.color;
      on.setAttribute("aria-label", `Recolor the ${name}`);
      const color = element("input");
      color.type = "color";
      color.value = choice.color ?? (part === "FACE" ? "#101010" : "#ffffff");
      color.setAttribute("aria-label", `Color for the ${name}`);
      const showOn = () => colorCell.classList.toggle("off", !on.checked);
      const use = (value: string) => {
        on.checked = true;
        showOn();
        set({ color: value });
      };
      const hex = hexBox(color, `the ${name}`, use);
      on.addEventListener("change", () => {
        showOn();
        set({ color: on.checked ? color.value : undefined });
      });
      color.addEventListener("input", () => {
        hex.value = color.value;
        use(color.value);
      });
      colorCell.append(on, color, hex);
      showOn();
    }
    table.append(label, source, colorCell);
  }

  // Tail shape
  const tail = element("div");
  const mode = element("select");
  mode.setAttribute("aria-label", "Tail shape");
  mode.add(new Option("Default (the character's, or the tail skin's own)", "", false, !look.tail));
  mode.add(new Option("Custom", "custom", false, !!look.tail));
  mode.addEventListener("change", () => {
    // (Custom starts from the tail skin's own shape, if it has one.)
    if (mode.value) look.tail = { ...(skins.find((s) => s.id === look.parts.TAIL?.skin)?.tail ?? TAIL_DEFAULT) };
    else delete look.tail;
    saveSoon();
    renderEditor();
  });
  const tailHead = element("div");
  tailHead.className = "tailHead";
  tailHead.append(element("span", "Tail shape"), mode);
  tail.append(tailHead);
  if (look.tail) {
    const labels: Record<keyof TailShape, string> = { length: "Length", wideness: "Wideness", roundness: "Roundness" };
    for (const key of Object.keys(TAIL_RANGES) as Array<keyof TailShape>) {
      const { min, max, step } = TAIL_RANGES[key];
      const row = element("label");
      row.className = "slider";
      const slider = element("input");
      slider.type = "range";
      slider.min = String(min);
      slider.max = String(max);
      slider.step = String(step);
      slider.value = String(look.tail[key]);
      // (How far along it is, for the filled part of the line: options.html.)
      const showFill = () => slider.style.setProperty("--fill", `${((Number(slider.value) - min) / (max - min)) * 100}%`);
      showFill();
      const value = element("output", String(look.tail[key]));
      slider.addEventListener("input", () => {
        look.tail = clampTail({ ...look.tail!, [key]: Number(slider.value) });
        value.textContent = String(look.tail[key]);
        showFill();
        saveSoon();
      });
      row.append(element("span", labels[key]), slider, value);
      tail.append(row);
    }
  }
  // DMS's asymmetric tail: for tail skins drawn with a band per side (WebLook.AsymmetricTail).
  const asymmetric = element("label");
  asymmetric.className = "asymmetricTail";
  asymmetric.title = "For tail skins drawn as three stacked bands, one per side: the tail shows the one facing you";
  const asymmetricBox = element("input");
  asymmetricBox.type = "checkbox";
  asymmetricBox.checked = look.asymmetricTail === true;
  asymmetricBox.addEventListener("change", () => {
    if (asymmetricBox.checked) look.asymmetricTail = true;
    else delete look.asymmetricTail;
    saveSoon();
  });
  asymmetric.append(asymmetricBox, "Asymmetric tail");
  tail.append(asymmetric);

  // Undo changes: back to how the look was when editing began (a new look:
  // empty). Reset to default: every part the game's, no colors, the
  // character's own tail (Undo changes brings it back).
  const replaceLook = (next: Look) => {
    looks = looks.map((l) => (l.id === next.id ? next : l));
    saveSoon();
    renderEditor();
  };
  undoButton = button("Undo changes", "Undo the changes since you started editing", () =>
    replaceLook(beforeEditing ? structuredClone(beforeEditing) : { id: look.id, name: look.name, parts: {} }));
  resetButton = button("Reset to default", "Make every part the game's, with no colors", () =>
    replaceLook({ id: look.id, name: look.name, parts: {} }));
  const actions = element("div");
  actions.className = "editorActions";
  actions.append(undoButton, resetButton);
  for (const b of [undoButton, resetButton]) b.classList.add("small");
  updateEditorActions();

  const note = element("p",
    "Changes show on open pages straight away; Cancel undoes them. Choose the look for a Slugcat in the popup.");
  note.className = "note";
  fields.replaceChildren(head, fill, colorAll, table, tail, actions, note);
}

// --- Preview ---

// The dresser's Slugcat, wearing the look being edited. (Started the first
// time a look is edited: the box has no size before.)
let preview: Preview | null = null;
for (const [id, name] of CHARACTERS) previewCharacter.add(new Option(name, id));
for (const size of SIZES) previewSize.add(new Option(size, size));
previewSize.value = "Large";

function showPreview(): void {
  if (!editing) return;
  if (!preview) {
    preview = createPreview($("stage"), $("ledge"));
    preview.setStill(holdStill);
    preview.setTPose(tPose);
  }
  preview.show({
    slugcat: previewCharacter.value as SlugcatId,
    size: previewSize.value as SlugcatSize,
    pup: previewPup.getAttribute("aria-pressed") === "true",
    skin: LOOK_PREFIX + editing,
  });
}
for (const control of [previewCharacter, previewSize]) control.addEventListener("change", showPreview);
/** Flips a "Name: On/Off" toggle button; returns whether it's on now. */
const toggle = (button: HTMLButtonElement, name: string) => {
  const on = button.getAttribute("aria-pressed") !== "true";
  button.setAttribute("aria-pressed", String(on));
  button.textContent = `${name}: ${on ? "On" : "Off"}`;
  return on;
};
previewPup.addEventListener("click", () => {
  toggle(previewPup, "Pup");
  showPreview();
});
let holdStill = true;
previewStill.addEventListener("click", () => {
  holdStill = toggle(previewStill, "Hold still");
  preview?.setStill(holdStill);
});
let tPose = false;
previewTPose.addEventListener("click", () => {
  tPose = toggle(previewTPose, "T-pose");
  preview?.setTPose(tPose);
});

// Settings: saved as soon as they change (open pages pick them up straight away).
const saveFrameRate = (rate: number) => chrome.storage.local.set({ [FRAME_RATE_KEY]: rate });
/** The frame rate's choices; any other rate is a custom one, typed in beside them. */
const FRAME_RATE_CHOICES = [
  { value: "60", label: "60 a second" },
  { value: "30", label: "30 a second" },
  { value: "0", label: "Max (your screen's rate)" }, // (with the rate, once measured: screenRate)
  { value: "custom", label: "Custom…" },
];
const showCustomRate = (shown: boolean) => {
  frameRateCustom.hidden = !shown;
  frameRateUnit.hidden = !shown;
};
/**
 * The screen's refresh rate (frames a second), timed from this page's
 * animation frames over half a second, or null if that doesn't look like a
 * screen's (a background tab's frames come about once a second, if at all).
 */
function screenRate(): Promise<number | null> {
  return new Promise((done) => {
    const times: number[] = [];
    const step = (time: number) => {
      times.push(time);
      if (time - times[0] < 500) return void requestAnimationFrame(step);
      const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
      const rate = 1000 / gaps[gaps.length >> 1];
      // Screens run at common rates (59.94 shows as 60): the nearest one, if this is close.
      const common = [24, 25, 30, 48, 50, 60, 75, 90, 100, 120, 144, 165, 170, 180, 200, 240, 280, 300, 360];
      const near = common.find((c) => Math.abs(rate - c) / c < 0.04);
      done(rate >= 20 && rate <= 500 ? near ?? Math.round(rate) : null);
    };
    requestAnimationFrame(step);
  });
}

/** The screen's rate, once measured (screenRate), and the last custom rate (put back if what's typed isn't one). */
let screenHz: number | null = null;
let customRate = DEFAULT_FRAME_RATE;
/** Beside a custom rate: its range, and that the screen shows fewer if it's above the screen's rate. */
const showCustomNote = () => {
  frameRateUnit.textContent = screenHz && customRate > screenHz
    ? `a second (your screen shows ${screenHz}, so that's as many as you'll see)`
    : `a second (${MIN_FRAME_RATE} to ${MAX_FRAME_RATE})`;
};
frameRateCustom.min = String(MIN_FRAME_RATE);
frameRateCustom.max = String(MAX_FRAME_RATE);
frameRateCustom.addEventListener("change", () => {
  const typed = Number(frameRateCustom.value);
  // (Nothing, 0 or not a number: the last custom rate stays. 0 isn't "max" here; that's its own choice.)
  if (frameRateCustom.value.trim() !== "" && Number.isFinite(typed) && typed > 0) customRate = clampFrameRate(typed);
  frameRateCustom.value = String(customRate); // (kept within its range)
  showCustomNote();
  void saveFrameRate(customRate);
});
void Promise.all([chrome.storage.local.get(FRAME_RATE_KEY), screenRate()]).then(([stored, measured]) => {
  screenHz = measured;
  const rate = readFrameRate(stored[FRAME_RATE_KEY]);
  if (screenHz) FRAME_RATE_CHOICES.find((c) => c.value === "0")!.label = `Max (your screen's ${screenHz} a second)`;
  const preset = FRAME_RATE_CHOICES.some((c) => c.value === String(rate));
  customRate = rate || DEFAULT_FRAME_RATE;
  frameRateCustom.value = String(customRate);
  showCustomNote();
  showCustomRate(!preset);
  $<HTMLSpanElement>("frameRateChoice").replaceWith(dropdown(
    $<HTMLSpanElement>("frameRateLabel").textContent ?? "", FRAME_RATE_CHOICES, preset ? String(rate) : "custom", null,
    () => {},
    (value) => {
      showCustomRate(value === "custom");
      if (value !== "custom") {
        void saveFrameRate(Number(value));
        return;
      }
      frameRateCustom.focus();
      frameRateCustom.select();
      frameRateCustom.dispatchEvent(new Event("change")); // (saves the number shown, so Custom… takes effect at once)
    },
  ));
});

function render(): void {
  renderSkins();
  renderLooks();
  renderEditor();
}

async function reload(): Promise<void> {
  await savePending();
  [skins, looks] = await Promise.all([listSkins(), listLooks()]);
  render();
}

void reload();
