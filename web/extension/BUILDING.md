# Building Slugcat In My Browser from source

These steps rebuild the browser extension, including the Firefox add-on
(`web/extension/dist-firefox` and its zip), from this source code.

## Requirements

Windows, macOS or Linux, with:

- **Node.js 22** (built with 22.19.0) and the npm that comes with it.
  Install from https://nodejs.org/ (the 22.x LTS).
- **.NET SDK 9.0** (built with 9.0.304). Install from
  https://dotnet.microsoft.com/download/dotnet/9.0; older 9.0 SDKs are under
  "All .NET 9.0 downloads". The source's `global.json` makes `dotnet` use a
  9.0 SDK even when newer ones are installed.
- The SDK's **wasm-tools** workload, for compiling the simulation to
  WebAssembly ahead of time: `dotnet workload install wasm-tools`, run in
  the source's folder (so it's installed for the 9.0 SDK).

The .NET SDK version matters for an exact copy: `dotnet publish` names some
runtime files by their content hash (for example
`slugcat/_framework/dotnet.runtime.<hash>.js`), and another SDK version
produces another runtime. So do the workload's versions: the release build
lists them in its log (the `dotnet workload list` step of
`.github/workflows/firefox.yml`).

Rain World itself is **not** needed: the sprites and sounds the extension uses
are already extracted, in `assets/ingested`.

## Build

From the root of the source:

```sh
cd web/site
npm ci
npm run build:extension
```

`npm run build:extension` runs these scripts in `web/site/scripts`:

1. `build-wasm.mjs`: compiles the C# simulation (`src/SlugcatCore` and
   `web/SlugcatWasm`) to WebAssembly with `dotnet publish -c Release`, and
   copies the sprites and sounds from `assets/ingested` into
   `web/site/public/slugcat`. Then `build-embed.mjs` adds `config.json` there
   (from `web/site/src/slugcat/default-config.json`; it also builds the
   website's `slugcat.js`, which the extension doesn't use).
2. `build-wasm.mjs --aot`: compiles the simulation again, this time ahead of
   time (`dotnet publish -c Release -p:RunAOTCompilation=true`, a few
   minutes), into `web/SlugcatWasm/bin/publish-aot`. The extension uses this
   runtime (it runs several times faster); the website keeps the one from
   step 1.
3. `build-extension.mjs`: bundles and minifies `web/extension/src/*.ts` (and
   the shared code they import from `web/site/src/slugcat`) with esbuild into
   `content.js`, `auto.js`, `background.js`, `popup.js`, `options.js`,
   `frame.js` and `sim.js`, copies the manifest, HTML, icons, the sprites,
   sounds and `config.json` from step 1 and the runtime from step 2, and writes
   two builds:
   - `web/extension/dist`: Chrome and Edge (`background.js` as a service worker)
   - `web/extension/dist-firefox`: the same files, with Firefox's
     `browser_specific_settings` added to `manifest.json` and `background.js`
     as a background script (Firefox has no background service workers)
4. `zip-extension.mjs`: zips them into
   `web/extension/slugcat-in-my-browser-<version>.zip` and
   `web/extension/slugcat-in-my-browser-firefox-<version>.zip`.

The Firefox add-on is `web/extension/dist-firefox`, zipped as
`slugcat-in-my-browser-firefox-<version>.zip`.

## What in the add-on is generated

- `content.js`, `auto.js`, `background.js`, `popup.js`, `options.js`, `frame.js`,
  `sim.js`: esbuild bundles of the TypeScript in `web/extension/src` and
  `web/site/src/slugcat`.
- `slugcat/_framework/*`: the .NET WebAssembly runtime and the simulation
  compiled ahead of time to WebAssembly, produced by Microsoft's
  `dotnet publish` with the wasm-tools workload.

Everything else (`manifest.json`, `popup.html`, `options.html`, `frame.html`, `icons/`, and
`slugcat/atlas`, `slugcat/sound`, `slugcat/config.json`) is copied from the
source as is (`config.json` with `maxSlugcats` raised to 1000).
