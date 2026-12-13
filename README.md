# Slugcat In My Website

**Live: [tristanpinzari.github.io/SlugcatInMyWebsite](https://tristanpinzari.github.io/SlugcatInMyWebsite/)**

![Eight Slugcats walking, climbing and jumping between the ledges of the playground page](morescugsboingboing.gif)

Rain World's Slugcats living on a web page. A C# simulation (AI, movement,
physics, procedural animation) is compiled to WebAssembly and drawn on a canvas
over a Next.js page. Page elements marked as terrain become ledges and walls the
Slugcats walk, climb and jump between.

Based on the desktop pet [SlugcatInMyMonitor](https://github.com/leesiuuuu/Slugcat-In-My-Monitor),
reduced to the shared simulation plus a browser host. This is an unofficial fan
project, not affiliated with Videocult or Akupara Games.

It's open source, and contributions are very welcome: ideas, bug reports and
code alike. See [Contributing](#contributing).

## Contents

- [Browser extension](#browser-extension): [install & update](#install--update),
  [using it](#using-it), [customization](#customization)
- [Adding Slugcats to your own site](#adding-slugcats-to-your-own-site) and its
  [settings](#settings-configjson)
- [Contributing](#contributing), then for developers:
  [requirements](#requirements), [getting started](#getting-started),
  [when to rebuild](#when-to-rebuild), [using your own sprites](#using-your-own-sprites),
  [building and releasing the extension](#building-and-releasing-the-extension),
  [deploying](#deploying-to-github-pages), [layout](#layout)
- [License](#license)

## Browser extension

![Slugcats added by the extension to a Reddit post, running and jumping across the page's header, sidebar and post](scugextensiondemo.gif)

`web/extension` is **Slugcat In My Browser**, a browser extension that adds
Slugcats to whatever page you're on. It's the same engine as the site; the
difference is that it finds terrain by itself: elements that draw a visible box
(a background, border or shadow), images, video and form controls. It skips
text, invisible elements, page-wide wrappers and anything fixed or sticky on
screen (headers that follow the scroll would fling the Slugcats around). Round
elements are walked over their outline. It rescans the page once a second, so
content that loads later becomes terrain too.

It only runs where you ask: clicking its icon grants access to that one tab
(`activeTab`), and nothing runs anywhere else, unless you turn on
[Follow tabs](#using-it), which asks for access to all sites.

### Install & update

No building needed: both come ready-made from this repo's releases.

#### Chrome, Edge, Opera and other Chromium browsers

To install:

1. Download
   [slugcat-in-my-browser.zip](https://github.com/TristanPinzari/SlugcatInMyWebsite/releases/download/extension/slugcat-in-my-browser.zip)
   (always the latest version) and extract it.
2. Open `chrome://extensions` (`edge://extensions` in Edge, `opera://extensions`
   in Opera) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the extracted folder.
4. Click the extension's icon on any page. Pin it from the puzzle-piece menu
   to keep it in the toolbar.

To update, download the zip again, then either replace the old folder's files
with the new ones and press the reload icon on the extension, or **Load
unpacked** the new folder (it replaces the old copy). The browser doesn't
update it by itself. Your looks, skins and settings are kept either way;
removing the extension deletes them. (Copies from before 0.3.2 lose them once,
on the update to it, when the extension's ID became permanent: Share your looks
first to bring them over.)

#### Firefox (140 or later)

To install, open
[slugcat-in-my-browser.xpi](https://github.com/TristanPinzari/SlugcatInMyWebsite/releases/download/firefox/slugcat-in-my-browser.xpi)
in Firefox and click **Add**. It's signed by Mozilla, so it stays installed.
Click its icon on any page; pin it from the puzzle-piece menu to keep it in the
toolbar.

It updates itself: Firefox checks about once a day and installs new versions in
the background, keeping your looks, skins and settings. To update straight
away: `about:addons` → the gear menu → **Check for Updates**.

### Using it

Click the toolbar icon on any page and the Slugcats in its list (one of each,
to start) drop in. The popup is the same control panel as the website's, and
changes apply as you make them, up to 1000 Slugcats. Browser pages (like
`chrome://` and `about:` pages) and the extension stores don't allow
extensions. Sound always starts off: after a refresh the browser won't play
audio until you click the page. The Slugcats move 60 times a second; the
options page's **Settings** (the popup's **Settings & customization**
button) can lower that to 30 to save CPU and battery, set your own (15 to
360), or set it to max to match a faster screen.

When the automatic terrain gets a page wrong, **Edit terrain** in the popup
outlines the terrain on the page. Click a box to choose: **Terrain**, **Not
terrain** or **Automatic**, for **this box** or **all like it** (every post in
a feed, say), on **this page**, **pages like this** (every post page, where
only an id and title change in the address; the menu shows the pattern) or the
**whole site**. Shift+click just switches a box; ↑ picks a bigger box and ↓
one behind (under an overlay); Alt+click uses the page as usual; Ctrl+Z
undoes; **Hide all** switches the automatic terrain off (on this page, pages
like this or the whole site, saved like a choice), leaving just the boxes you
choose as Terrain; Esc finishes.

Choices are saved (`src/editor.ts`) by what tends to stay the same on a page,
like boxes' classes and test ids, not their position, and one box among many
alike also by the start of its text, so they keep working as a feed loads
more (`src/selectors.ts`). A page's own choices win over those for pages like
it, which win over the site's. Pages and sites not used for 60 days are
forgotten, and **Clear terrain** forgets them all.

**Follow tabs** (off by default) makes the Slugcats come along to every tab
you look at, carrying on from where they were on your screen in the tab you
left: one sitting on a box stays put if the new page has a box there, and falls
onto whatever is below if not. Turning it on asks the browser for access to all
sites (declined, it stays off; turned off, the permission is given back).
**This site: Hidden** hides them on a site, and keeps them from following you
there.

- Each tab runs its own simulation: leaving a tab saves each Slugcat's position
  relative to the window, its velocity and facing (`src/handoff.ts`), and the
  next tab starts from there. A jump in mid-ability, say, doesn't carry over.
- They start on a page once you look at it (`src/auto.ts`), so background tabs
  don't load anything; every tab with Slugcats has its own copy of the runtime
  in memory.
- A background script (`src/background.ts`) sets it up again after the
  extension is updated or the browser restarts.

### Customization

![Dressing Slugcats on the extension's options page: picking skins for each body part and recoloring them, with a Slugcat beside the editor wearing each change](customizationdemo.gif)

<sub>Skins in this demo: [Wolfycatt's Assorted Sprites](https://steamcommunity.com/sharedfiles/filedetails/?id=2964580987) by Wolfycatt.</sub>

Each Slugcat can wear a look: the skin each body part comes from, part colors,
and the tail's shape. Skins use the same format as the Rain World mod
[Dress My Slugcat](https://steamcommunity.com/sharedfiles/filedetails/?id=2948971756)
(DMS), so skins made for it work here as they are. The extension doesn't use or
need DMS; it only reads files in the same format.

1. Open the extension's options: the popup's **Settings & customization** button, or
   `chrome://extensions` → the extension's **Details** → **Extension options**
   (in Firefox, `about:addons` → the extension → **Options**).
2. Under **Skins**, click **Add skins from a folder…** and pick a skin's
   folder, a pack holding several, or a mod's folder. Steam Workshop mods are
   in `C:\Program Files (x86)\Steam\steamapps\workshop\content\312520` (on a
   Mac, `~/Library/Application Support/Steam/steamapps/workshop/content/312520`),
   one folder per mod; pick `312520` itself to add every mod's skins at once.
   The page shows your system's path, with a button to copy it.
3. Under **Looks**, click **New look**: choose the skin each body part comes
   from (or hide it), recolor parts, and shape the tail (length, wideness and
   roundness; **Asymmetric tail** is for tail skins drawn with a band per
   side). **Use a skin for every part it has…** wears a whole skin. A
   Slugcat beside the editor wears the look as you change it, and tries on any
   skin you point at in a list before you pick it. It starts as the character
   the look is for (parts with no color take the character's), and
   **T-pose** holds its arms out, since they're usually tucked away.
4. In the popup, choose **Default** (the game's look) or a look for each
   Slugcat. Changes to a look show on open pages straight away.

Already dressed your Slugcats with DMS in the game? **Import from Dress My
Slugcat…** reads its save file, `customization.dat` (on Windows, in
`%USERPROFILE%\AppData\LocalLow\Videocult\Rain World\DressMySlugcat`; on a Mac,
in `~/Library/Application Support/Videocult/Rain World/DressMySlugcat`), and
makes a look for each character you dressed. In Chrome, Edge and Opera,
**Import again** then re-reads the same file without the file picker.

**Share** on a look copies it as a code to paste anywhere; **Add from code…**
adds a shared look (with the same skins added, it looks the same). **Duplicate**
starts a variation of a look.

The files stay in the browser, kept by the extension (IndexedDB) and never
uploaded. A skin's art belongs to its author: check its terms before using it.

A skin is a folder with a `metadata.json` and sprite sheets (`.png` + `.txt`)
using the game's sprite names; a folder of sprite sheets without one works as a
skin too. A skin provides only the body parts it has every sprite of,
left/right variants (`LeftHeadA0`, `RightHeadA0`) follow the way the Slugcat
faces, and the tail uses the skin's `TailTexture` (with **Asymmetric tail**,
the texture is three bands stacked top to bottom, and the tail shows the third
that fits which way it's swung, as in DMS). A part's color is the look's if
set, else the skin's default (from `metadata.json`), else the character's;
sprites drawn in color keep their own. A page loads only the skins its
Slugcats' looks use. Reading skins and looks: `src/skins.ts` (and
`src/dmsImport.ts`); drawing them: `web/SlugcatWasm/WebSkin.cs` and `WebLook.cs`.

Not supported from the format: the tail "lift" setting, which DMS itself
doesn't use.

## Adding Slugcats to your own site

Works on any site: plain HTML, React, Vue, WordPress and so on.

1. **Get the `slugcat/` folder.** `npm run wasm` in `web/site` builds it into
   `web/site/public/slugcat/`: `slugcat.js`, the .NET runtime (`_framework/`),
   the sprites (`atlas/`), the settings (`config.json`) and the optional sound
   effects (`sound/`, see [Optional: sound](#optional-sound); you can leave it
   out).
2. **Put it where your site serves static files**: next to your `index.html`,
   or in `public/` (Next.js, Vite, Astro) or `static/` (SvelteKit, Hugo).
3. **Add the script once**, in a layout shared by every page:

   ```html
   <script
     src="/slugcat/slugcat.js"
     data-slugcats="survivor saint:large rivulet:small:pup"
     defer
   ></script>
   ```

4. **Mark what they can walk on** with an attribute on any element:

   ```html
   <nav data-slugcat-terrain>…</nav>
   <img data-slugcat-terrain="circle" src="avatar.png" />
   ```

5. **Optional: change the settings** in `slugcat/config.json`: the Slugcat cap,
   how often they use their abilities, and how readily each character hops off
   ledges (see [Settings](#settings-configjson)). Just reload the page after
   editing; nothing needs rebuilding.

The script draws a full-window canvas on top of the page; clicks pass through
it, except on a Slugcat, which you can pick up and throw. It finds
`_framework/`, `atlas/` and `config.json` next to itself, so the folder works
at any path.

When you update to a newer `slugcat/` folder, its `config.json` has the
default values again: copy your edited one back over it, or keep your settings
outside the folder and point `data-config` at them.

### Optional: sound

The Slugcats can play Rain World's sound effects: footsteps, jumps, landings and
their abilities. Sound is **off by default**, and while it's off it costs
nothing: no sound files are downloaded and no sound work runs.

1. Keep the `sound/` folder inside `slugcat/` (about 1.5 MB, or 4 MB with the
   meows). If you never want sound, you can delete it.
2. Turn it on, either with `data-sound` on the script tag or with
   `"sound": { "enabled": true }` in `config.json`. Set the volume there too
   (`"volume"`, 0 to 1, default 0.5), or from code with `Slugcats.setSound(true)`
   and `Slugcats.setSoundVolume(0.3)`.

   ```html
   <script src="/slugcat/slugcat.js" data-slugcats="survivor monk" data-sound defer></script>
   ```

Browsers block audio until the visitor has clicked or pressed a key on the page,
so the sounds start (and the clips download) after their first interaction.
Only the clips the page needs are downloaded: the shared movement sounds plus
the abilities and meows of the characters on the page (a few hundred KB, not
the whole folder), with more variations fetched as sounds get played.
Sounds are panned left or right by where the Slugcat is on screen, and Slugcats
scrolled far out of view are quieter. The clips are Rain World's audio, under
the same terms as the sprites.

#### Meows

Picking up a Slugcat makes it meow, with the
[Push To Meow](https://steamcommunity.com/sharedfiles/filedetails/?id=3257541402)
mod's animation: a blink and a glance up (Spearmaster also wiggles its tail).
Push To Meow is by andreweathan (idea and programming), cioss (meow sound
design), vultumast and misname.
The animation always plays. The meow *sound* comes from the mod itself, so it's
only there if the mod was installed when the sounds were extracted:

1. Subscribe to Push To Meow on the Steam Workshop (it doesn't need to be enabled
   in the game).
2. Run `dotnet run --project tools/Ingest` again (or point it at the mod with
   `--push-to-meow "<mod folder>"`), then `npm run wasm`.

Each character gets the mod's voice for it (pups included). The meow clips are
the mod's work, licensed under the
[GPL-3.0](https://www.gnu.org/licenses/gpl-3.0.html) (see the mod's
[source](https://github.com/Andrew-Eathan/push-to-meow)), not under this
project's MIT License: if you publish them on your site, credit Push To Meow and
its authors and keep them under the GPL-3.0.

### Script options

| Attribute       | Meaning                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-slugcats` | Slugcats to start with, separated by spaces: `name[:size][:pup]`. Names: `survivor` (or `white`), `monk` (`yellow`), `hunter` (`red`), `gourmand`, `artificer`, `spearmaster`, `rivulet`, `saint`, `inv`, `watcher`. Default: one Survivor |
| `data-size`     | Default size: `small`, `normal` (default), `large`                                                                                                                                                                                         |
| `data-collide`  | Slugcats bump into each other                                                                                                                                                                                                              |
| `data-sound`    | Sound effects on (`data-sound="false"` forces them off); overrides `"sound"` in the config. Needs `sound/` (see [Optional: sound](#optional-sound))                                                                                         |
| `data-config`   | URL of the settings file (default: `config.json` next to `slugcat.js`; see [Settings](#settings-configjson))                                                                                                                               |
| `data-z-index`  | z-index of the canvas (default 1000)                                                                                                                                                                                                       |

### Terrain

- `data-slugcat-terrain`: the element's top is a ledge and its sides are walls.
- `data-slugcat-terrain="circle"` (or `"ellipse"`): they walk over the round outline.
- The bottom of the window is the floor. Ledges stay put while the page scrolls.
- Elements are re-measured every frame, so terrain added later (or by a
  single-page app's navigation) works automatically.

### From code

The script exposes `window.Slugcats`:

```js
const key = Slugcats.add("artificer", { size: "Large", pup: false }); // null at the cap
Slugcats.update(key, { slugcat: "saint" });
Slugcats.remove(key);
Slugcats.removeAll();
Slugcats.list(); // [{ key, slugcat, size, pup }, ...]
Slugcats.setCollide(true);
Slugcats.setSound(true); // starts after the visitor's first click or key press
Slugcats.setSoundVolume(0.3); // 0..1
await Slugcats.ready; // { pupAvailable, maxSlugcats }
Slugcats.destroy(); // remove the overlay
```

### In this repo's React code

The demo page uses the same engine through a React component:

```tsx
import SlugcatLayer from "@/slugcat/SlugcatLayer";

<SlugcatLayer
  pets={[{ key: "a", slugcat: "saint", size: "Large", pup: false }]}
  collide
/>;
```

The sprites are Rain World's: keep it to personal, non-commercial sites, and
credit the game and this project.

## Settings (`config.json`)

On your own site, this is `slugcat/config.json` (or whatever `data-config`
points to). On this repo's demo site, it's `web/site/public/config.json`.
Either way, reload the page after editing it. The file explains each setting
in `"// ..."` keys: JSON has no comments, so keys starting with `//` are notes
that the loader skips, and you can add your own.

```json
{
  "maxSlugcats": 8,
  "sound": { "enabled": false, "volume": 0.5 },
  "abilityRest": {
    "default": { "minSeconds": 20, "maxSeconds": 45 },
    "artificer": { "minSeconds": 20, "maxSeconds": 45 },
    "saint": { "minSeconds": 20, "maxSeconds": 45 },
    "spearmaster": { "minSeconds": 20, "maxSeconds": 45 }
  },
  "dropOff": {
    "default": { "minSeconds": 5, "maxSeconds": 11, "eagerness": 1 },
    "monk": { "eagerness": 0.5 },
    "rivulet": { "eagerness": 2 }
  }
}
```

- `maxSlugcats`: how many Slugcats can be active at once.
- `sound`: whether sound effects start on (`enabled`, default `false`) and their
  `volume` (0 to 1, default 0.5). See [Optional: sound](#optional-sound).
- `abilityRest`: after an explosive jump, tongue shot, spear throw or (Watcher)
  vanishing, a Slugcat waits a random time in this range before using its
  ability again. `0`/`0` disables the rest.
- `dropOff`: how readily a Slugcat hops off the edge of the element it's on.
  - `minSeconds`/`maxSeconds`: the wait between hops (default 5–11).
  - `eagerness`: `1` is the default, `0` means never. Higher values make hopping
    more tempting and also let less confident Slugcats do it, and above `1` a
    Slugcat in the middle of an element sometimes walks to the nearer edge just
    to hop off (bold characters like Artificer and Rivulet already hop more than
    cautious ones like Monk).
  - Every field is optional: character entries fill gaps from `default`.
- Character keys: `default`, `survivor`, `monk`, `hunter`, `gourmand`,
  `artificer`, `spearmaster`, `rivulet`, `saint`, `inv`, `watcher`.

Problems in the file are reported in the browser console and fall back to defaults.

## Contributing

This is an open-source project, and contributions are very welcome: there are
far more ideas than time to build them.

- **Found a bug or have an idea?** [Open an issue](https://github.com/TristanPinzari/SlugcatInMyWebsite/issues/new).
  Bug reports, feature suggestions and questions all help. For a bug, say what
  you did, what happened, and which browser and device you were on (a
  screenshot or the browser console's error helps a lot).
- **Want to build something?** Pick an [open issue](https://github.com/TristanPinzari/SlugcatInMyWebsite/issues)
  or suggest your own, fork the repository and open a pull request.
  [Getting started](#getting-started) sets everything up; you don't need
  Rain World installed, since the sprites and sounds are already included.
  For bigger changes, open an issue first so we can talk about the approach.
- **Some ideas** people have asked for: pole and beam climbing, more of Rain
  World's movement and abilities, customization on the website (the extension
  has it), a more advanced terrain editor, and more.

Contributions are under the project's [MIT License](LICENSE) (Rain World's own
assets aren't; see [License](#license)).

## Requirements

- [.NET 9 SDK](https://dotnet.microsoft.com/download)
- Node.js 20 or later
- For the extension's release build only: the SDK's wasm-tools workload
  (`dotnet workload install wasm-tools`, run in this repo so it's installed
  for the .NET 9 SDK that `global.json` picks)

That's all for working on the site or the extension, on Windows, macOS or
Linux: the extracted sprites and sounds are committed in `assets/ingested`.
Only re-extracting them needs Windows and a purchased, locally installed copy
of **Rain World**.

## Getting started

```powershell
# 1. (Optional: the extracted ones are already in assets/ingested.) Extract the
#    Slugcat sprites and sound effects from your Rain World install. Finds the
#    game through Steam; otherwise pass --rain-world "<game folder>". Add
#    --no-sound to skip the sounds. Meows come from the Push To Meow mod, if
#    installed (see "Meows" below).
dotnet run --project tools/Ingest

# 2. Install and run the site. The first run also builds the WebAssembly bundle.
cd web/site
npm install
npm run dev
```

Open http://localhost:3000.

## When to rebuild

| You changed                                  | Do this                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| `web/site/src` (TypeScript, React, CSS)      | Nothing; `npm run dev` hot-reloads it (`npm run embed` rebuilds `slugcat.js`) |
| `web/site/public/config.json`                | Reload the page                                                               |
| C# in `src/SlugcatCore` or `web/SlugcatWasm` | `npm run wasm` in `web/site`, then fully reload the page                      |
| The Rain World install                       | `dotnet run --project tools/Ingest`, then `npm run wasm`                      |

The .NET runtime loads once per page, so C# changes need a full reload (Ctrl+R);
hot reload alone keeps the old simulation running.

## Using your own sprites

You can replace the Slugcats' sprites with your own art, or with sprites from a
Rain World mod. You don't need Rain World installed, and nothing is changed for
good: your sprites go into a separate file, and deleting it brings the game's
back.

**How it works:** the game's sprites are in `assets/ingested/`
(`rainWorld.simmatlas` for the base game, `rainworldmsc.simmatlas` for
Downpour). Each is a sprite sheet image plus a list of the sprites on it, in a
format made for this project. Extra sheets in that folder are loaded after the
game's, and a sprite in them replaces the game's sprite with the same name
(`HeadA0`, `BodyA`, `LegsA3` and so on).

Run the commands below from the repository's root folder (after
[Getting started](#getting-started)).

### Your own art

1. Unpack the game's sheet into a normal image and sprite list:

   ```powershell
   dotnet run --project tools/Ingest -- unpack assets/ingested/rainWorld.simmatlas
   ```

   This writes `assets/unpacked/rainWorld.png` (the sheet) and
   `assets/unpacked/rainWorld.txt` (where each sprite is: search it for a name
   such as `"HeadA0.png"` to find its `frame`, the x, y, width and height).
2. Open `rainWorld.png` in any image editor and paint over the sprites you
   want to change. Keep each sprite in the same place and size, and draw the
   parts that take the character's color in white and grays: the game tints
   them by multiplying in each Slugcat's color.
3. Pack it into your own sheet:

   ```powershell
   dotnet run --project tools/Ingest -- pack assets/unpacked/rainWorld.png assets/unpacked/rainWorld.txt
   ```

   This writes `assets/ingested/custom-rainWorld.simmatlas`. The game's sheet
   stays as it was.
4. See it: in `web/site`, run `npm run wasm`, then `npm run dev` and open
   http://localhost:3000. (For the extension, `npm run extension` after
   `npm run wasm`.)

### A mod's sprites

1. Convert the mod's sprite sheets. A mod keeps them as `.png` + `.txt` pairs,
   usually in an `atlases` folder; Steam Workshop mods are in
   `steamapps\workshop\content\312520\<id>`.

   ```powershell
   dotnet run --project tools/Ingest -- mod "<mod folder>"
   ```

   It only reads the mod's folder, and writes
   `assets/ingested/mod-<mod id>-<sheet>.simmatlas` for each sheet it finds.
2. See it, as in step 4 above.

Mods whose sprites replace the game's by name work this way, skins in the
Dress My Slugcat format included (every Slugcat gets the skin; the browser
extension can give each Slugcat its own look, see
[Customization](#customization)). Mods that add new sprite names or body
parts convert without errors, but the Slugcats won't use their sprites. Sprites
stored rotated in a sheet aren't supported; they're left out, with a warning.

A mod's sprites belong to its author: check its terms before using them, and
before publishing them anywhere (a site, a fork, a pull request).

### Undoing it

Delete the `custom-…` or `mod-…` files from `assets/ingested/` and run
`npm run wasm` again. `git status` shows anything you've added. (To edit the
game's own sheet instead of adding one, give `pack` an `--out`, such as
`--out assets/ingested/rainWorld.simmatlas`; `git checkout
assets/ingested/rainWorld.simmatlas` puts the original back.)

## Building and releasing the extension

### How it works

Many sites (Reddit, GitHub, …) have a Content Security Policy that forbids
compiling WebAssembly on their pages, and that applies to an extension's
content script too. So the simulation runs in an invisible extension iframe
laid over the page (`src/frame.ts`), which follows the extension's own policy
instead, and inside it in a worker (`src/sim.ts`), so the simulation never
holds up the page's own scrolling (Firefox runs such an iframe on the page's
thread); the iframe draws the frames the worker sends. The content script
(`src/content.ts`) does the page's side: it finds the terrain, tracks
scrolling and the pointer, sends them to the simulation every frame, decides
when a press lands on a Slugcat, and plays the sound.

### Building it yourself

```powershell
cd web/site
npm run wasm        # if you haven't already (or after changing the C#)
npm run wasm:aot    # optional: the faster runtime releases use (a few minutes; needs wasm-tools)
npm run extension   # -> web/extension/dist and web/extension/dist-firefox
```

Without `npm run wasm:aot` the extension uses the website's interpreted
runtime, which is fine for trying changes but several times slower. Once it's
been built, change the C# and `npm run extension` asks you to run it again.

`npm run build:extension` does all of it from scratch and zips the result; see
[web/extension/BUILDING.md](web/extension/BUILDING.md) for the exact versions
(it's what Mozilla's reviewers follow).

- **Chrome or Edge:** open `chrome://extensions`, turn on **Developer mode**,
  click **Load unpacked** and pick `web/extension/dist`.
- **Firefox (140 or later):** `web/extension/dist-firefox` is the same
  extension with Firefox's manifest additions (an add-on ID and a declaration
  that it collects no data). Open `about:debugging`, choose **This Firefox**,
  click **Load Temporary Add-on** and pick
  `web/extension/dist-firefox/manifest.json`. Firefox removes temporary
  add-ons when it restarts; a permanent install needs Mozilla's signature.

`npm run zip` zips what's built, with `manifest.json` at the top, the shape
extension stores and other people's Load unpacked want: `dist` into
`web/extension/slugcat-in-my-browser-<version>.zip` and `dist-firefox` into
`slugcat-in-my-browser-firefox-<version>.zip` (`version` from
`manifest.json`).

### Releasing a new version

Raise `version` in [web/extension/manifest.json](web/extension/manifest.json)
and push to `main`. Then:

- **Chrome/Edge:** the deploy workflow replaces the zip on the `extension`
  release (only when the version changed: replacing it resets its download
  count, so earlier downloads are kept in its notes).
- **Firefox:** the "Publish the Firefox add-on" workflow (`firefox.yml`)
  builds it, gets it signed by addons.mozilla.org (unlisted, with its source
  code; `web/site/scripts/sign-firefox.mjs`) and replaces the `.xpi` on the
  `firefox` release, keeping its download count the same way. It needs an AMO
  API key (addons.mozilla.org → Tools → Manage API Keys) in the repository
  secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`. If Mozilla holds a version
  for a person to review, the run stops after 30 minutes; run it again from
  the Actions tab once it's signed. (Never delete the add-on on AMO: its ID
  can't be reused.)
- Installed Firefox copies update themselves: the Firefox build's `update_url`
  points at `firefox/updates.json` on the GitHub Pages site, which the deploy
  workflow writes with the version in `manifest.json`; Firefox checks it about
  once a day and downloads the `.xpi` from the release.
- The "Update download count" workflow writes the total downloads of both into
  the `extension` release's notes after each release and about hourly (GitHub's
  schedules are best-effort), or when run from the Actions tab.

To sign by hand instead: `npm run build:extension`, zip the source
(`git archive --format=zip -o web/extension/slugcat-in-my-browser-firefox-source.zip HEAD -- . ':!*.gif'`),
upload both to the add-on on addons.mozilla.org as a new version, then
`gh release upload firefox slugcat-in-my-browser.xpi --clobber`.

The extension bundles the .NET runtime, sprites and sounds (about 9 MB, 4.6 MB
zipped), so it distributes Rain World's assets more widely than a fan site;
it's shared from this repo's releases (and signed but unlisted on
addons.mozilla.org) while permission to publish it on the extension stores is
pending.

## Deploying to GitHub Pages

`.github/workflows/deploy.yml` builds and publishes the site on every push to
`main`, at `https://<user>.github.io/<repo>/`.

1. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Commit the extracted sprites and sounds in `assets/ingested/` (the build
   server has no Rain World install to extract them from) and push.

Note that this makes Rain World's sprites and sound effects public, in the
repository and on the site.

To try the exact Pages build locally: `$env:PAGES_BASE_PATH="/<repo>"; npm run build`
in `web/site` produces `web/site/out/`, which expects to be served under `/<repo>/`.

## Layout

| Path                   | What                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/SlugcatCore`      | The simulation: AI, movement, physics, collision, pose, draw order                                                                                                              |
| `web/SlugcatWasm`      | Browser host: compiles SlugcatCore to WebAssembly, exposes a JavaScript API, and draws skins and looks (`WebSkin.cs`, `WebLook.cs`)                                             |
| `web/site`             | Next.js demo site                                                                                                                                                               |
| `web/site/src/slugcat` | The overlay: `engine.ts` (loads the runtime, measures terrain, replays draw commands on a canvas), `embed.ts` (the standalone `slugcat.js`), `SlugcatLayer.tsx` (React wrapper), `sound.ts` (optional sound effects) |
| `web/extension`        | Browser extension: manifest, popup, content script, the simulation frame, the page terrain detector (`src/terrain.ts`), Follow tabs (`src/auto.ts`, `src/handoff.ts`, `src/background.ts`) and customization (`src/skins.ts`, `src/dmsImport.ts`, the options page and its `src/preview.ts`); built into `dist/` and `dist-firefox/` by `npm run extension` in `web/site` |
| `tools/Ingest`         | One-time extraction of the sprites (from `resources.assets`) and sound effects (from the `loadedsoundeffects` bundle), and the `unpack`, `pack` and `mod` sprite sheet commands ([Using your own sprites](#using-your-own-sprites)) |
| `assets/ingested`      | Extracted sprites (`*.simmatlas`) and sounds (`sound/`: WAV clips + `sounds.json`), committed for the Pages build                                                               |

## License

The code written for this project and for SlugcatInMyMonitor is under the
[MIT License](LICENSE). That doesn't cover Rain World's code, characters,
names, sprites or sounds, which belong to Videocult and Akupara Games, or the
Push To Meow meows, which are under the GPL-3.0; [LICENSE](LICENSE) spells this
out.

Rain World and related names and assets belong to their respective owners. Only
use sprites extracted from a copy of the game you own.
