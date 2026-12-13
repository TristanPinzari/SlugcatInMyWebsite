// CSS selectors for the terrain editor's choices (editor.ts): ways to find a
// box again when the page is loaded again, or every box like it. They describe
// a box by what tends to stay the same between visits (its tag, meaningful
// classes, test ids and stable ids) rather than its position among its
// siblings, which shifts whenever a feed loads more or a layout is tested.
// Ids and classes that look generated (by a framework or a CSS-in-JS library:
// "ember123", "css-1x2y3z", ":r1:") change on every load, so they're left out.

/** Attributes sites put on boxes to name them for tests or styling, which rarely change. */
const NAMING_ATTRIBUTES = ["data-testid", "data-test-id", "data-test", "data-qa", "data-component", "data-module"];

/** Whether an id or class looks like a name a person gave (stays) rather than a generated one (changes). */
function stable(token: string): boolean {
  if (token.length < 2 || token.length > 40) return false;
  if (/\d{3,}/.test(token)) return false; // ember123, item-48213
  if (/^(css|sc|jsx|emotion|svelte|styled|tw)-/i.test(token)) return false; // CSS-in-JS
  if (/^x[0-9a-z]{5,8}$/.test(token)) return false; // atomic classes (x1n2onr6)
  if (/^_/.test(token) || /__[A-Za-z0-9]{5,}$/.test(token)) return false; // CSS modules (_3XyZ1, card__a8F3k)
  if (/[:[\]{}]/.test(token)) return false; // React's useId (:r1:), Tailwind's arbitrary values
  if (/[a-z][A-Z].*\d|\d.*[a-z][A-Z]/.test(token) && !/[-_]/.test(token)) return false; // hashes (aB3dE9)
  return true;
}

const stableClasses = (element: Element) => [...element.classList].filter(stable).slice(0, 3);

/** This element on its own, by tag, stable classes and naming attribute (no position). */
function describe(element: Element): string {
  let text = element.tagName.toLowerCase();
  for (const name of NAMING_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value && stable(value.replace(/\s+/g, "-"))) {
      text += `[${name}="${CSS.escape(value)}"]`;
      break;
    }
  }
  for (const token of stableClasses(element)) text += `.${CSS.escape(token)}`;
  return text;
}

/** "#id" if the element's id looks stable and is unique on the page. */
function idSelector(element: Element): string | null {
  if (!element.id || !stable(element.id)) return null;
  const selector = `#${CSS.escape(element.id)}`;
  return document.querySelectorAll(selector).length === 1 ? selector : null;
}

const count = (selector: string) => {
  try {
    return document.querySelectorAll(selector).length;
  } catch {
    return Infinity;
  }
};

/**
 * A selector for just this element: its description, with its parents'
 * descriptions in front until that finds it alone (or a parent's stable id
 * anchors it). A position (:nth-of-type) is only added where a parent holds
 * several children with the same description.
 */
export function uniqueSelector(element: Element): string {
  const id = idSelector(element);
  if (id) return id;
  const parts: string[] = [];
  for (let e: Element | null = element; e && e !== document.documentElement; e = e.parentElement) {
    const anchor = e === element ? null : idSelector(e);
    if (anchor) {
      parts.unshift(anchor);
      break;
    }
    let part = describe(e);
    const parent = e.parentElement;
    if (parent) {
      const alike = [...parent.children].filter((child) => child.tagName === e!.tagName && child.matches(part));
      if (alike.length > 1) {
        const sameTag = [...parent.children].filter((child) => child.tagName === e!.tagName);
        part += `:nth-of-type(${sameTag.indexOf(e) + 1})`;
      }
    }
    parts.unshift(part);
    if (parts.length >= 2 && count(parts.join(" > ")) === 1) break;
  }
  const selector = parts.join(" > ");
  return count(selector) === 1 ? selector : positionalSelector(element);
}

/** The element's path by position (the last resort: it breaks when the page's layout shifts). */
function positionalSelector(element: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = element; e && e !== document.documentElement; e = e.parentElement) {
    const id = idSelector(e);
    if (id) {
      parts.unshift(id);
      break;
    }
    const tag = e.tagName.toLowerCase();
    const parent = e.parentElement;
    const sameTag = parent ? [...parent.children].filter((child) => child.tagName === e!.tagName) : [];
    parts.unshift(sameTag.length > 1 ? `${tag}:nth-of-type(${sameTag.indexOf(e) + 1})` : tag);
  }
  return parts.join(" > ");
}

/**
 * A selector for this element and every one like it: its description, with
 * just enough of its parents' in front that it isn't a bare tag (a "div" on
 * its own would find half the page).
 */
export function similarSelector(element: Element): string {
  const parts = [describe(element)];
  let e = element.parentElement;
  while (e && e !== document.documentElement && parts.every((part) => /^[a-z0-9-]+$/.test(part))) {
    const anchor = idSelector(e);
    parts.unshift(anchor ?? describe(e));
    if (anchor) break;
    e = e.parentElement;
  }
  return parts.join(" > ");
}

/** The start of an element's text, the way it's compared (spaces collapsed). */
const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);

/** A selector without positions: the box and every one like it in the same place. */
const withoutPositions = (selector: string) => selector.replace(/:nth-of-type\(\d+\)/g, "");

/**
 * How to find just this box again: its selector and, when only a position
 * tells it apart from boxes like it (posts in a feed, say), the start of its
 * text too, since a feed's posts move when more load but keep their text.
 */
export function boxOf(element: Element): { selector: string; text?: string } {
  const selector = uniqueSelector(element);
  if (!selector.includes(":nth-of-type(")) return { selector };
  const text = textOf(element);
  if (text.length < 3) return { selector };
  // (Only if the text tells it apart from the others.)
  const alike = findAll(withoutPositions(selector), true).filter((other) => textOf(other) === text);
  return alike.length === 1 ? { selector, text } : { selector };
}

/**
 * The elements a selector finds now (none if it doesn't work anymore). With
 * `text` (boxOf): the box like it with that text, else the one in its place.
 */
export function findAll(selector: string, all: boolean, text?: string): Element[] {
  try {
    if (all) return [...document.querySelectorAll(selector)];
    if (text) {
      const match = [...document.querySelectorAll(withoutPositions(selector))].find((element) => textOf(element) === text);
      if (match) return [match];
    }
    const element = document.querySelector(selector);
    return element ? [element] : [];
  } catch {
    return [];
  }
}
