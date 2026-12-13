// Builds the browser extension (web/extension) into web/extension/dist, ready
// to load unpacked: chrome://extensions -> Developer mode -> Load unpacked.
// Also web/extension/dist-firefox: the same files with Firefox's manifest
// additions (an add-on ID and its data collection declaration); load it in
// about:debugging -> This Firefox -> Load Temporary Add-on.
//   - content.js, auto.js, background.js, popup.js, options.js, frame.js and
//     sim.js (its worker) bundled from web/extension/src (with the same engine
//     as the website, from web/site/src/slugcat)
//   - manifest.json, popup.html, options.html, frame.html and the icons
//   - slugcat/: the sprites, sounds and config.json, copied from public/slugcat
//     (so run `npm run wasm` first), with maxSlugcats at 1000; and the .NET
//     runtime compiled ahead of time (`npm run wasm:aot`), or, if that hasn't
//     been built, the website's interpreted one from public/slugcat
//
//   node scripts/build-extension.mjs
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const extension = resolve(site, "..", "extension");
const runtime = join(site, "public", "slugcat");
const out = join(extension, "dist");
const outFirefox = join(extension, "dist-firefox");

if (!existsSync(join(runtime, "_framework"))) {
  console.error("[extension] public/slugcat/_framework is missing; run `npm run wasm` first.");
  process.exit(1);
}

// The runtime compiled ahead of time (build-wasm.mjs --aot), if it's been built.
const repo = resolve(site, "..", "..");
const aotDir = join(repo, "web", "SlugcatWasm", "bin", "publish-aot");
const aotFramework = join(aotDir, "wwwroot", "_framework");
/** Written when build-wasm.mjs --aot finishes (the runtime's own files keep the SDK's dates). */
const aotBuilt = join(aotDir, "built.txt");
/** When the newest of the files under these folders (or these files) was changed (ms). */
const newest = (paths) => Math.max(0, ...paths.flatMap((path) => {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [statSync(path).mtimeMs];
  return readdirSync(path, { recursive: true }).map(String)
    .filter((name) => !/(^|[\\/])(bin|obj)([\\/]|$)/.test(name))
    .map((name) => statSync(join(path, name)).mtimeMs);
}));
let framework = join(runtime, "_framework");
if (existsSync(aotFramework)) {
  // (Built before the simulation's last change, it would ship an old simulation.)
  const source = newest([join(repo, "src", "SlugcatCore"), join(repo, "web", "SlugcatWasm")]);
  if (!existsSync(aotBuilt) || source > statSync(aotBuilt).mtimeMs) {
    console.error("[extension] The simulation changed since its ahead-of-time build; run `npm run wasm:aot` first " +
      "(or, to try a change quickly with the slower interpreted runtime, delete web/SlugcatWasm/bin/publish-aot).");
    process.exit(1);
  }
  framework = aotFramework;
} else {
  console.warn("[extension] Using the interpreted runtime (slower): run `npm run wasm:aot` for the one releases use.");
}

rmSync(out, { recursive: true, force: true });
rmSync(outFirefox, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: {
    content: join(extension, "src", "content.ts"),
    auto: join(extension, "src", "auto.ts"),
    background: join(extension, "src", "background.ts"),
    popup: join(extension, "src", "popup.ts"),
    options: join(extension, "src", "options.ts"),
    frame: join(extension, "src", "frame.ts"),
    sim: join(extension, "src", "sim.ts"), // (the frame's worker)
  },
  outdir: out,
  bundle: true,
  format: "iife", // content scripts are classic scripts
  target: "es2020",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
});

cpSync(join(extension, "manifest.json"), join(out, "manifest.json"));
cpSync(join(extension, "src", "popup.html"), join(out, "popup.html"));
cpSync(join(extension, "src", "options.html"), join(out, "options.html"));
cpSync(join(extension, "src", "frame.html"), join(out, "frame.html"));
cpSync(join(extension, "icons"), join(out, "icons"), { recursive: true });
// The runtime folder also has .br/.gz copies of each file for web servers;
// an extension reads files straight from disk, so leave those out.
const uncompressed = (path) => !path.endsWith(".br") && !path.endsWith(".gz");
cpSync(framework, join(out, "slugcat", "_framework"), { recursive: true, filter: uncompressed });
for (const part of ["atlas", "sound", "config.json"]) {
  const from = join(runtime, part);
  if (existsSync(from)) cpSync(from, join(out, "slugcat", part), { recursive: true, filter: uncompressed });
}
// The website's config, but with room for far more Slugcats (the popup's list
// is capped by it too).
const config = join(out, "slugcat", "config.json");
writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), maxSlugcats: 1000 }, null, 2) + "\n");
// Unix line endings in the text files, whatever the OS and git settings (a
// Windows checkout and the .NET SDK on Windows write \r\n), so building on any
// OS gives the same files: add-on reviewers rebuild it and compare.
const normalize = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) normalize(path);
    else if (/\.(html|json)$/.test(name)) {
      const text = readFileSync(path, "utf8");
      if (text.includes("\r\n")) writeFileSync(path, text.replace(/\r\n/g, "\n"));
    }
  }
};
normalize(out);
// Firefox: the same extension, plus what Firefox and addons.mozilla.org need.
cpSync(out, outFirefox, { recursive: true });
const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
// manifest.json names background.js both ways; each build keeps its browser's.
// Chrome runs it as a service worker (and warns about "scripts").
const chromeManifest = structuredClone(manifest);
delete chromeManifest.background.scripts;
writeFileSync(join(out, "manifest.json"), JSON.stringify(chromeManifest, null, 2) + "\n");
// Firefox runs it from "scripts" (it has no background service workers).
delete manifest.background.service_worker;
// "key" fixes the extension's ID in Chrome, Edge and Opera (so a copy loaded
// from another folder keeps its looks and settings); Firefox has its own ID.
delete manifest.key;
manifest.browser_specific_settings = {
  gecko: {
    // Never delete the add-on on addons.mozilla.org: a deleted add-on's ID can't
    // be used again (the first one, slugcat-in-my-browser@…, is gone that way).
    id: "slugcatinmybrowser@tristanpinzari.github.io",
    // Firefox 140 is the first to understand data_collection_permissions.
    strict_min_version: "140.0",
    // It collects nothing (everything stays in the extension's local storage).
    data_collection_permissions: { required: ["none"] },
    // Where Firefox looks for updates (about once a day): written by the
    // deploy workflow on GitHub Pages from manifest.json's version.
    update_url: "https://tristanpinzari.github.io/SlugcatInMyWebsite/firefox/updates.json",
  },
};
writeFileSync(join(outFirefox, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log(`[extension] Built web/extension/dist (Chrome/Edge) and dist-firefox, with the ${framework === aotFramework ? "ahead-of-time" : "interpreted"} runtime; \`npm run zip\` zips them.`);
