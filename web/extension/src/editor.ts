// The terrain editor: an optional mode (the popup's "Edit terrain") for fixing
// the automatic terrain detection (terrain.ts) on a page. Detection still runs
// as usual; here you pick boxes and choose whether they're terrain, and those
// choices win over the guesswork. A choice covers one box or every box like it
// (selectors.ts), on this page or the whole site, and is saved in the
// extension's storage (terrainEdits.ts), so it applies whenever the Slugcats
// are there again, editor open or not.
import type { TerrainElement } from "../../site/src/slugcat/engine";
import { boxOf, findAll, similarSelector } from "./selectors";
import type { TerrainOverrides } from "./terrain";
import { likeKey, pageKey, pathPattern, readEdits, siteKey, type SavedEdits, type TerrainRule } from "./terrainEdits";

/** Where a choice applies: this page, pages like it (terrainEdits.ts pathPattern) or the whole site. */
export type Scope = "page" | "like" | "site";
/** From the broadest to the narrowest: a narrower one's choices win. */
const SCOPES: Scope[] = ["site", "like", "page"];
const empty = (): SavedEdits => ({ rules: [], used: 0 });
const here = (): string => location.origin + location.pathname;
const keysFor = (): Record<Scope, string> => ({ page: pageKey(location), like: likeKey(location), site: siteKey(location) });

/**
 * What the choices make of the page (TerrainRules.resolve): the boxes made
 * terrain or not, how many choices find anything here, and whether "Hide all"
 * applies (no automatic terrain, only the boxes chosen as terrain).
 */
export type ResolvedTerrain = TerrainOverrides & { applied: number; hideAutomatic: boolean };
/** The choices of every scope at one moment (for Undo). */
type Snapshot = Record<Scope, Pick<SavedEdits, "rules" | "hideAutomatic">>;

/** The terrain choices that apply on this page: the site's, then pages like it, then the page's own (saved in the extension's storage). */
export class TerrainRules {
  private saved: Record<Scope, SavedEdits> = { page: empty(), like: empty(), site: empty() };
  /**
   * The page the choices are for, and where they're saved. Sites that are one
   * app (Discord, YouTube) change the address without loading a new page, so
   * this follows the address (resolve) rather than reading it once.
   */
  private place = here();
  private keys = keysFor();
  /** Earlier choices, for Undo (this page only). */
  private history: Snapshot[] = [];
  private readonly onStorage: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;

  /** `changed` is called when the choices change, here or elsewhere (the popup's "Clear terrain"). */
  constructor(private readonly changed: () => void) {
    this.onStorage = (changes, area) => {
      if (area !== "local") return;
      for (const scope of SCOPES) {
        if (!(this.keys[scope] in changes)) continue;
        const value = changes[this.keys[scope]].newValue;
        this.saved[scope] = value === undefined ? empty() : readEdits(value);
        changed();
      }
    };
    chrome.storage.onChanged.addListener(this.onStorage);
  }

  /** Whether "pages like this" means more than this page (some part of its address changes between such pages). */
  get hasLike(): boolean {
    return pathPattern(location.pathname) !== location.pathname;
  }

  async load(): Promise<void> {
    const place = this.place;
    const stored = await chrome.storage.local.get(SCOPES.map((scope) => this.keys[scope]));
    if (place !== this.place) return; // (the address changed meanwhile: the new page's load counts)
    for (const scope of SCOPES) {
      if (stored[this.keys[scope]] === undefined) continue;
      this.saved[scope] = readEdits(stored[this.keys[scope]]);
      void this.store(scope); // marks them as used now, so they aren't pruned as stale
    }
  }

  /** How many choices are saved for this page, pages like it, or its site ("Hide all" counts as one). */
  count(scope: Scope): number {
    return this.saved[scope].rules.length + (this.saved[scope].hideAutomatic ? 1 : 0);
  }

  /** Where "Hide all" was chosen for this page (the narrowest), if anywhere. */
  get hiddenIn(): Scope | undefined {
    return [...SCOPES].reverse().find((scope) => this.saved[scope].hideAutomatic);
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  /** Every choice, the broadest first (a later one wins). */
  private get everyRule(): TerrainRule[] {
    return SCOPES.flatMap((scope) => this.saved[scope].rules);
  }

  /**
   * What the choices make of the page right now: the boxes made terrain or
   * not (a later choice wins over an earlier one, and a narrower scope's over
   * a broader one's), and how many of the choices find anything here.
   */
  resolve(): ResolvedTerrain {
    this.follow();
    const state = new Map<Element, boolean>();
    let applied = 0;
    for (const rule of this.everyRule) {
      const found = findAll(rule.selector, rule.all, rule.text);
      if (found.length > 0) applied++;
      for (const element of found) state.set(element, rule.terrain);
    }
    const include = new Set<Element>(), exclude = new Set<Element>();
    for (const [element, terrain] of state) (terrain ? include : exclude).add(element);
    return { include, exclude, applied, hideAutomatic: this.hiddenIn !== undefined };
  }

  /** The boxes a choice for this one would cover: just it, or every box like it. */
  targets(element: Element, all: boolean): Element[] {
    return all ? findAll(similarSelector(element), true) : [element];
  }

  /**
   * The boxes your choices covering this element cover (it, and any other box
   * an "all like it" choice covers): what going back to automatic for it resets.
   */
  chosenWith(element: Element): Set<Element> {
    const covered = new Set<Element>();
    for (const rule of this.everyRule) {
      const found = findAll(rule.selector, rule.all, rule.text);
      if (found.includes(element)) for (const other of found) covered.add(other);
    }
    return covered;
  }

  /** Makes the element (or every one like it) terrain or not, on this page, pages like it or the whole site. */
  set(element: Element, terrain: boolean, all: boolean, scope: Scope): void {
    this.remember();
    const box = all ? { selector: similarSelector(element) } : boxOf(element);
    this.saved[scope].rules = [
      ...this.saved[scope].rules.filter((rule) => !(rule.selector === box.selector && rule.all === all)),
      { ...box, terrain, all },
    ];
    // (The choice should show here: drop narrower choices that would hide it.)
    const targets = this.targets(element, all);
    for (const narrower of SCOPES.slice(SCOPES.indexOf(scope) + 1)) this.drop(narrower, targets);
    for (const each of SCOPES) void this.store(each);
    this.changed();
  }

  /** Forgets every choice covering the element: back to the automatic detection for it. */
  automatic(element: Element): void {
    this.remember();
    for (const scope of SCOPES) {
      this.drop(scope, [element]);
      void this.store(scope);
    }
    this.changed();
  }

  /** "Hide all": no automatic terrain on this page, pages like it or the whole site, only the boxes chosen as terrain. */
  hideAutomatic(scope: Scope): void {
    this.remember();
    this.saved[scope].hideAutomatic = true;
    void this.store(scope);
    this.changed();
  }

  /** Brings the automatic terrain back here: forgets "Hide all" wherever it was chosen for this page. */
  showAutomatic(): void {
    this.remember();
    for (const scope of SCOPES) {
      if (!this.saved[scope].hideAutomatic) continue;
      delete this.saved[scope].hideAutomatic;
      void this.store(scope);
    }
    this.changed();
  }

  /** Forgets every choice for the page, for pages like it, or for the site. */
  clear(scope: Scope): void {
    this.remember();
    this.saved[scope].rules = [];
    delete this.saved[scope].hideAutomatic;
    void this.store(scope);
    this.changed();
  }

  undo(): void {
    const before = this.history.pop();
    if (!before) return;
    for (const scope of SCOPES) {
      this.saved[scope].rules = before[scope].rules;
      if (before[scope].hideAutomatic) this.saved[scope].hideAutomatic = true;
      else delete this.saved[scope].hideAutomatic;
      void this.store(scope);
    }
    this.changed();
  }

  destroy(): void {
    chrome.storage?.onChanged.removeListener(this.onStorage); // (gone if the extension was removed)
  }

  /** If the address changed without a new page loading, switches to the new address's choices. */
  private follow(): void {
    if (here() === this.place) return;
    this.place = here();
    this.keys = keysFor();
    this.saved = { page: empty(), like: empty(), site: empty() };
    this.history = [];
    void this.load().then(() => this.changed());
  }

  private remember(): void {
    const snapshot = (scope: Scope) => ({ rules: [...this.saved[scope].rules], hideAutomatic: this.saved[scope].hideAutomatic });
    this.history.push({ page: snapshot("page"), like: snapshot("like"), site: snapshot("site") });
    if (this.history.length > 50) this.history.shift();
  }

  /** Removes the choices (of one scope) that cover any of these elements. */
  private drop(scope: Scope, elements: Element[]): void {
    this.saved[scope].rules = this.saved[scope].rules
      .filter((rule) => !findAll(rule.selector, rule.all, rule.text).some((found) => elements.includes(found)));
  }

  private store(scope: Scope): Promise<void> {
    if (this.count(scope) === 0) return chrome.storage.local.remove(this.keys[scope]);
    this.saved[scope].used = Date.now();
    return chrome.storage.local.set({ [this.keys[scope]]: this.saved[scope] });
  }
}

const STYLE = `
  :host { all: initial; }
  .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
  .box { position: fixed; box-sizing: border-box; pointer-events: none; }
  .terrain { border: 2px solid rgba(120, 220, 140, 0.9); background: rgba(120, 220, 140, 0.12); }
  .excluded { border: 2px dashed rgba(240, 110, 110, 0.9); background: rgba(240, 110, 110, 0.08); }
  .target { border: 2px solid rgba(255, 210, 90, 0.95); background: rgba(255, 210, 90, 0.15); }
  .hover { border: 2px dashed #fff; box-shadow: 0 0 0 1px #000; }
  .round { border-radius: 50%; }
  .bar, .menu {
    position: fixed; color: #e6e6eb; background: rgba(8, 8, 10, 0.94); border: 1px solid #6e6c78;
    border-radius: 3px; font: 11px/1.4 Arial, Helvetica, sans-serif; letter-spacing: 0.06em;
    pointer-events: auto; z-index: 2147483647;
  }
  .bar {
    left: 50%; transform: translateX(-50%); display: flex; gap: 8px; align-items: center; padding: 6px 10px;
    flex-wrap: wrap; justify-content: center; max-width: calc(100vw - 40px);
  }
  .bar.top { top: 10px; }
  .bar.bottom { bottom: 10px; }
  .bar b, .menu b { letter-spacing: 0.1em; text-transform: uppercase; }
  .bar span, .menu .note { color: #8d8b96; }
  .menu { display: grid; gap: 7px; padding: 9px 10px; width: max-content; max-width: 300px; }
  .menu[hidden], .menu .note[hidden] { display: none; }
  .menu .note { max-width: 280px; overflow-wrap: anywhere; }
  .menu .row { display: flex; gap: 6px; flex-wrap: wrap; }
  button {
    height: 20px; padding: 0 7px; color: #e6e6eb; background: transparent; border: 1px solid #6e6c78;
    border-radius: 3px; font: inherit; letter-spacing: 0.1em; text-transform: uppercase; cursor: pointer;
  }
  button:hover:not(:disabled) { border-color: #fff; }
  button:active:not(:disabled) { color: #000; background: #fff; }
  button:disabled { color: #6e6c78; border-color: rgba(110, 108, 120, 0.5); cursor: default; }
  button[aria-pressed="true"] { color: #000; background: #e6e6eb; border-color: #e6e6eb; }
`;

/**
 * The editing mode: outlines the terrain (green) and what you've ruled out
 * (red), highlights the box under the pointer, and opens a menu of choices for
 * it on click (Shift+click just switches it, on this page). Arrow up picks the
 * hovered box's parent, arrow down a box behind it; Alt+click uses the page as
 * usual; Escape (or Done) ends it. "Hide all" switches the automatic terrain
 * off for this visit (nothing saved), leaving just the boxes you choose as Terrain.
 */
export class TerrainEditor {
  /** Everything the editor draws; leave it out of terrain and picking. */
  readonly host = document.createElement("div");
  active = false;

  private readonly layer: HTMLDivElement;
  private readonly hoverBox: HTMLDivElement;
  private readonly pool: HTMLDivElement[] = [];
  private readonly bar: HTMLDivElement;
  private readonly hint: HTMLSpanElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly hideButton: HTMLButtonElement;
  private readonly resetPage: HTMLButtonElement;
  private readonly resetLike: HTMLButtonElement;
  private readonly resetSite: HTMLButtonElement;
  private readonly menu: HTMLDivElement;
  /** What's under the pointer, front to back, and how far the pick is from the front one: up (parents) or down (behind). */
  private stack: Element[] = [];
  private level = 0;
  private picked: Element | null = null;
  /** The box the open menu is for, and the menu's choices (each menu starts at this box, this page). */
  private menuFor: Element | null = null;
  private all = false;
  /** The boxes the open menu's choice would cover (outlined in yellow). */
  private menuTargets: Element[] = [];
  private where: Scope = "page";
  /** What the hint shows, to update it when that changes (also elsewhere: the popup's "Clear terrain"). */
  private shown = "";

  constructor(
    private readonly rules: TerrainRules,
    /** Call after a change, to look for terrain again right away. */
    private readonly changed: () => void,
  ) {
    const root = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    this.layer = document.createElement("div");
    this.layer.className = "layer";
    this.hoverBox = document.createElement("div");
    this.hoverBox.className = "box hover";

    const button = (text: string, title: string, onClick: () => void) => {
      const b = document.createElement("button");
      b.textContent = text;
      b.title = title;
      b.addEventListener("click", onClick);
      return b;
    };
    this.bar = document.createElement("div");
    this.bar.className = "bar top";
    const title = document.createElement("b");
    title.textContent = "Terrain editor";
    this.hint = document.createElement("span");
    this.undoButton = button("Undo", "Undo your last change (Ctrl+Z)", () => this.undo());
    this.hideButton = button("Hide all", "", () => {
      if (this.rules.hiddenIn) {
        this.rules.showAutomatic();
        this.closeMenu();
      } else this.openHideMenu();
    });
    this.resetPage = button("Reset page", "Forget your choices for this page", () => this.rules.clear("page"));
    this.resetLike = button("Reset pages like this", "", () => this.rules.clear("like")); // (its title follows the address: updateBar)
    this.resetSite = button("Reset site", `Forget your choices for all of ${location.hostname}`, () => this.rules.clear("site"));
    const move = button("⇅", "Move this bar to the other edge of the window", () => {
      this.bar.classList.toggle("top");
      this.bar.classList.toggle("bottom");
    });
    const done = button("Done", "Finish editing (Esc)", () => this.setActive(false));
    this.bar.append(title, this.hint, this.undoButton, this.hideButton, this.resetPage, this.resetLike, this.resetSite, move, done);

    this.menu = document.createElement("div");
    this.menu.className = "menu";
    this.menu.hidden = true;

    this.layer.append(this.hoverBox, this.bar, this.menu);
    root.append(style, this.layer);
    this.host.style.display = "none";
    (document.body ?? document.documentElement).appendChild(this.host);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.host.style.display = active ? "" : "none";
    this.stack = [];
    this.picked = null;
    this.closeMenu();
  }

  /** Is the event on the editor's own bar or menu? */
  owns(event: Event): boolean {
    return event.composedPath().includes(this.host);
  }

  /** Escape: closes the menu, else ends editing. */
  escape(): void {
    if (!this.menu.hidden) this.closeMenu();
    else this.setActive(false);
  }

  undo(): void {
    this.rules.undo();
    this.closeMenu();
  }

  /** The pointer moved: find the boxes under it (front to back). */
  hover(x: number, y: number): void {
    if (this.menuFor) return; // (the pick stays put while its menu is open)
    const stack = document.elementsFromPoint(x, y).filter((element) =>
      element !== this.host && element !== document.documentElement && element !== document.body);
    if (stack[0] !== this.stack[0]) this.level = 0;
    this.stack = stack;
  }

  /** Arrow keys: pick a bigger box (the parent) or one behind (under an overlay, say). */
  climb(levels: number): void {
    if (this.menuFor) return;
    this.level = Math.max(1 - this.stack.length, this.level + levels);
  }

  /** A click on the page: the menu for the picked box (Shift: switch it at once, on this page). */
  click(terrain: TerrainElement[], x: number, y: number, quick: boolean): void {
    if (!this.menu.hidden) {
      this.closeMenu(); // (a click away from the menu closes it)
      return;
    }
    const element = this.picked;
    if (!element) return;
    const isTerrain = terrain.some((entry) => entry.element === element);
    if (quick) this.choose(element, !isTerrain, false, "page");
    else this.openMenu(element, isTerrain, x, y);
  }

  /** Every frame while editing: redraw the outlines. */
  frame(terrain: TerrainElement[], overrides: ResolvedTerrain): void {
    if (!this.active) return;
    if (this.menuFor && !this.menuFor.isConnected) this.closeMenu(); // (its box is gone: another page of a one-app site, say)
    this.updateBar(overrides.applied);
    let used = 0;
    const place = (element: Element, className: string, round: boolean) => {
      const r = element.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight || r.width < 1 || r.height < 1) return;
      let box = this.pool[used];
      if (!box) {
        box = document.createElement("div");
        this.pool.push(box);
        this.layer.insertBefore(box, this.hoverBox);
      }
      used++;
      box.className = `box ${className}${round ? " round" : ""}`;
      box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    };
    for (const { element, round } of terrain) place(element, "terrain", round);
    for (const element of overrides.exclude) place(element, "excluded", false);
    // With the menu open: the boxes its choice would cover.
    if (this.menuFor) for (const element of this.menuTargets) place(element, "target", false);
    for (let k = used; k < this.pool.length; k++) this.pool[k].style.cssText = "display:none";

    // The pick: the front box under the pointer, a parent of it (up) or one behind it (down).
    let picked: Element | null = this.menuFor;
    if (!picked) {
      if (this.level < 0) picked = this.stack[-this.level] ?? null;
      else {
        picked = this.stack[0] ?? null;
        for (let k = 0; k < this.level && picked?.parentElement && picked.parentElement !== document.body; k++)
          picked = picked.parentElement;
      }
    }
    this.picked = picked?.isConnected ? picked : null;
    if (this.picked) {
      const r = this.picked.getBoundingClientRect();
      this.hoverBox.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    } else {
      this.hoverBox.style.cssText = "display:none";
    }
  }

  destroy(): void {
    this.host.remove();
  }

  private choose(element: Element, terrain: boolean, all: boolean, where: Scope): void {
    this.rules.set(element, terrain, all, where);
    this.closeMenu();
  }

  /** The choices for a box: terrain or not or automatic, for it or all like it, on this page, pages like it or the site. */
  private openMenu(element: Element, isTerrain: boolean, x: number, y: number): void {
    this.menuFor = element;
    // (Always from the narrowest: a choice for every box, or for more pages, is a deliberate click.)
    this.all = false;
    this.where = "page";
    const render = () => {
      const button = (text: string, title: string, onClick: () => void, pressed?: boolean) => {
        const b = document.createElement("button");
        b.textContent = text;
        b.title = title;
        if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
        b.addEventListener("click", onClick);
        return b;
      };
      const row = (...children: Node[]) => {
        const div = document.createElement("div");
        div.className = "row";
        div.append(...children);
        return div;
      };
      this.menuTargets = this.rules.targets(element, this.all);
      const covered = this.rules.chosenWith(element).size;
      const chosen = covered > 0;
      const state = document.createElement("div");
      const name = document.createElement("b");
      name.textContent = isTerrain ? "Terrain" : "Not terrain";
      const how = document.createElement("span");
      how.className = "note";
      how.textContent = chosen ? " (your choice)" : " (automatic)";
      state.append(name, how);

      const alike = this.rules.targets(element, true).length;
      const which = row(
        button("This box", "Just this box", () => {
          this.all = false;
          render();
        }, !this.all),
        button(`All ${alike} like it`, "Every box like this one (shown in yellow), also ones that appear later", () => {
          this.all = true;
          render();
        }, this.all),
      );
      const place = (where: Scope, text: string, title: string) => button(text, title, () => {
        this.where = where;
        render();
      }, this.where === where);
      const pattern = pathPattern(location.pathname);
      const where = row(
        place("page", "This page", "Only on this page"),
        ...(this.rules.hasLike
          ? [place("like", "Pages like this", `On every page whose address is like this one's: ${location.hostname}${pattern} (* is any)`)]
          : []),
        place("site", `All of ${location.hostname}`, "On every page of this site"),
      );
      // (What "pages like this" means here, when it's chosen.)
      const likeNote = document.createElement("div");
      likeNote.className = "note";
      likeNote.textContent = `Pages like ${location.hostname}${pattern} (* is any)`;
      likeNote.hidden = this.where !== "like";
      const actions = row(
        button("Terrain", "Slugcats walk on it", () => this.choose(element, true, this.all, this.where)),
        button("Not terrain", "Slugcats pass through it", () => this.choose(element, false, this.all, this.where)),
        button(covered > 1 ? `Automatic (all ${covered})` : "Automatic",
          covered > 1
            ? `Forget your choices for this box: back to the automatic detection. One of them is for every box like it, so all ${covered} go back to automatic`
            : "Forget your choices for this box: back to the automatic detection", () => {
          this.rules.automatic(element);
          this.closeMenu();
        }),
      );
      actions.lastElementChild!.toggleAttribute("disabled", !chosen);
      this.menu.replaceChildren(state, which, where, likeNote, actions);
    };
    render();
    this.menu.hidden = false;
    // Next to the pointer, kept inside the window.
    const width = this.menu.offsetWidth, height = this.menu.offsetHeight;
    this.menu.style.left = `${Math.max(8, Math.min(x + 12, window.innerWidth - width - 8))}px`;
    this.menu.style.top = `${Math.max(8, Math.min(y + 12, window.innerHeight - height - 8))}px`;
  }

  /** Hide all's menu: where to hide the automatic terrain (saved, like a choice). */
  private openHideMenu(): void {
    const title = document.createElement("div");
    const name = document.createElement("b");
    name.textContent = "Hide all";
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = "No automatic terrain, only the boxes you choose as Terrain (new ones too, as they appear). Where?";
    title.append(name, note);
    const row = document.createElement("div");
    row.className = "row";
    const place = (scope: Scope, text: string, tip: string) => {
      const b = document.createElement("button");
      b.textContent = text;
      b.title = tip;
      b.addEventListener("click", () => {
        this.rules.hideAutomatic(scope);
        this.closeMenu();
      });
      return b;
    };
    row.append(
      place("page", "This page", "Only on this page"),
      ...(this.rules.hasLike
        ? [place("like", "Pages like this", `On every page whose address is like this one's: ${location.hostname}${pathPattern(location.pathname)} (* is any)`)]
        : []),
      place("site", `All of ${location.hostname}`, "On every page of this site"),
    );
    this.menu.replaceChildren(title, row);
    this.menu.hidden = false;
    // Under (or over) the bar, in the middle.
    const bar = this.bar.getBoundingClientRect();
    const width = this.menu.offsetWidth, height = this.menu.offsetHeight;
    this.menu.style.left = `${Math.max(8, (window.innerWidth - width) / 2)}px`;
    this.menu.style.top = `${this.bar.classList.contains("top") ? bar.bottom + 6 : bar.top - height - 6}px`;
  }

  private closeMenu(): void {
    this.menuFor = null;
    this.menuTargets = [];
    this.menu.hidden = true;
  }

  private updateBar(applied: number): void {
    const page = this.rules.count("page"), like = this.rules.count("like"), site = this.rules.count("site");
    const hidden = this.rules.hiddenIn;
    const key = [applied, page, like, site, hidden, this.rules.canUndo, location.pathname].join();
    if (key === this.shown) return;
    this.shown = key;
    this.resetLike.title = `Forget your choices for pages like this one (${pathPattern(location.pathname)})`;
    this.hint.textContent = [
      "Click a box for choices · Shift+click switches it · ↑/↓ bigger / behind · Alt+click uses the page",
      applied ? `${applied} of your choices apply here` : "",
      hidden ? `automatic terrain hidden (${{ page: "this page", like: "pages like this", site: "whole site" }[hidden]})` : "",
    ].filter(Boolean).join(" · ");
    this.undoButton.disabled = !this.rules.canUndo;
    this.hideButton.textContent = hidden ? "Show automatic" : "Hide all";
    this.hideButton.title = hidden
      ? "Bring back the automatic terrain here (forgets Hide all for this page, and wherever else it was chosen for it: pages like it, the site)"
      : "Switch off the automatic terrain, on this page, pages like it or the whole site (saved): only boxes you choose as Terrain are left";
    this.resetPage.disabled = page === 0;
    this.resetLike.hidden = like === 0;
    this.resetSite.hidden = site === 0;
  }
}
