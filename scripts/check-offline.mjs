import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const location = path.join(directory, entry.name);
    return entry.isDirectory() ? files(location) : [location];
  }));
  return nested.flat();
}

// Verify the built artifact, not just the source asset-copy configuration.
const packageRoot = path.join(root, "node_modules/@excalidraw/excalidraw/dist");
const fontRoot = path.join(packageRoot, "prod/fonts");
const fontFiles = await files(fontRoot);
assert(fontFiles.some((file) => file.endsWith(".woff2")), "No bundled fonts found");
for (const source of fontFiles) {
  const relative = path.relative(fontRoot, source);
  assert.deepEqual(
    await readFile(path.join(root, "dist/excalidraw/fonts", relative)),
    await readFile(source),
    `Missing or changed packaged font asset: ${relative}`,
  );
}

// An upstream upgrade must not introduce a font reference absent from the bundle.
let references = 0;
for (const file of await files(path.join(packageRoot, "dev"))) {
  if (!file.endsWith(".js")) continue;
  const source = await readFile(file, "utf8");
  for (const match of source.matchAll(/["']\.\/fonts\/([^"']+\.woff2)["']/g)) {
    await readFile(path.join(root, "dist/excalidraw/fonts", match[1]));
    references++;
  }
}
assert(references > 0, "Font-reference format changed; review the offline asset check");

const config = JSON.parse(await readFile(path.join(root, "src-tauri/tauri.conf.json")));
const directives = Object.fromEntries(config.app.security.csp.split(";").map((part) => {
  const [name, ...sources] = part.trim().split(/\s+/);
  return [name, sources];
}));
for (const name of ["default-src", "script-src", "style-src", "font-src", "img-src", "worker-src", "connect-src"]) {
  for (const source of directives[name] ?? directives["default-src"]) {
    assert(
      ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", "data:", "blob:", "ipc:", "http://ipc.localhost"].includes(source),
      `Unexpected remote source in production ${name}: ${source}`,
    );
  }
}
assert.deepEqual(directives["frame-src"], ["'none'"]);
assert.deepEqual(config.app.windows[0].onNewWindow, { action: "deny" });
console.log(`Offline artifact check passed: ${fontFiles.length} font assets, ${references} font references, local-only CSP.`);
