// Publishes web/SlugcatWasm (the C# simulation compiled to WebAssembly) and
// copies what the page needs into public/slugcat/:
//   public/slugcat/_framework/  .NET runtime + compiled simulation (dotnet.js entry)
//   public/slugcat/atlas/       ingested sprite atlases (*.simmatlas), if present
//   public/slugcat/sound/       ingested sound effects (*.wav + sounds.json), if present
//
//   node scripts/build-wasm.mjs               always rebuild
//   node scripts/build-wasm.mjs --if-missing  only if public/slugcat is missing
//   node scripts/build-wasm.mjs --aot         the browser extension's runtime instead:
//     compiled ahead of time (RunAOTCompilation) into web/SlugcatWasm/bin/publish-aot,
//     which build-extension.mjs uses. Several times faster than the interpreted one,
//     and smaller once running, but a bigger download and a slower build, so the
//     website keeps the interpreted one. Needs the wasm-tools workload (BUILDING.md).
//
// public/slugcat/ is generated and git-ignored (it contains Rain World art).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(site, "..", "..");
const project = join(repo, "web", "SlugcatWasm", "SlugcatWasm.csproj");
const publishDir = join(repo, "web", "SlugcatWasm", "bin", "publish");
const ingested = join(repo, "assets", "ingested");
const target = join(site, "public", "slugcat");

if (process.argv.includes("--aot")) {
  const aotDir = join(repo, "web", "SlugcatWasm", "bin", "publish-aot");
  console.log("[wasm] dotnet publish SlugcatWasm (Release, compiled ahead of time: a few minutes)...");
  rmSync(aotDir, { recursive: true, force: true });
  // Its own intermediate folder: the regular build reusing this one's (in the shared obj/) made a
  // runtime that fails as it starts ("NIY encountered in method <Module>:.cctor").
  const intermediate = join(repo, "web", "SlugcatWasm", "obj", "aot") + sep;
  execFileSync("dotnet", [
    "publish", project, "-c", "Release", "-p:RunAOTCompilation=true", `-p:IntermediateOutputPath=${intermediate}`,
    "-o", aotDir, "-nologo", "-v", "q",
  ], { stdio: "inherit" });
  // When it was built (the runtime's own files keep the SDK's dates), for build-extension.mjs to tell if it's out of date.
  writeFileSync(join(aotDir, "built.txt"), new Date().toISOString() + "\n");
  console.log("[wasm] Done: the extension's runtime in web/SlugcatWasm/bin/publish-aot.");
  process.exit(0);
}

if (process.argv.includes("--if-missing") && existsSync(join(target, "_framework", "dotnet.js"))) {
  console.log("[wasm] public/slugcat is up to date enough; run `npm run wasm` to rebuild.");
  process.exit(0);
}

console.log("[wasm] dotnet publish SlugcatWasm (Release)...");
// dotnet publish never deletes old fingerprinted files from its output folder,
// so start clean; otherwise every build's runtime piles up in public/slugcat.
rmSync(publishDir, { recursive: true, force: true });
execFileSync("dotnet", ["publish", project, "-c", "Release", "-o", publishDir, "-nologo", "-v", "q"], {
  stdio: "inherit",
});

rmSync(target, { recursive: true, force: true });
mkdirSync(join(target, "atlas"), { recursive: true });
cpSync(join(publishDir, "wwwroot", "_framework"), join(target, "_framework"), { recursive: true });

// Load order matters: later atlases override earlier ones (base, then More Slugcats).
const preferredOrder = ["rainWorld.simmatlas", "rainworldmsc.simmatlas"];
const atlases = (existsSync(ingested) ? readdirSync(ingested).filter((f) => f.endsWith(".simmatlas")) : [])
  .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
for (const file of atlases) cpSync(join(ingested, file), join(target, "atlas", file));
writeFileSync(join(target, "atlas", "index.json"), JSON.stringify(atlases, null, 2));

function rank(file) {
  const index = preferredOrder.indexOf(file);
  return index < 0 ? preferredOrder.length : index;
}
if (atlases.length === 0) {
  console.warn("[wasm] No ingested atlases found; the Slugcat will be drawn procedurally.");
  console.warn("[wasm] From the repo root run `dotnet run --project tools/Ingest` once, then `npm run wasm`.");
}

// Optional sound effects: only downloaded by the page when sound is turned on.
const sounds = join(ingested, "sound");
const hasSounds = existsSync(join(sounds, "sounds.json"));
if (hasSounds) cpSync(sounds, join(target, "sound"), { recursive: true });
console.log(`[wasm] Done: runtime + ${atlases.length} atlas file(s)${hasSounds ? " + sounds" : ""} in public/slugcat/.`);
