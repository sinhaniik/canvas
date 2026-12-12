<img src="public/local-canvas.png" alt="" width="80" />

# Local Canvas

A simple, offline Mac drawing app: Excalidraw's canvas with Obsidian-style local folders. Install it, choose a folder, and draw. Your diagrams belong on your disk, in ordinary files.

## Current status

All 10 steps are implemented for Intel macOS. The app uses Tauri 2, React, TypeScript, and the embedded Excalidraw editor. The editor provides drawing tools and shortcuts (including legacy fonts) and starts in the system light/dark theme. The main menu contains only local file operations, canvas controls, search, and shortcut help. AI, web embeds, promotional links, online library browsing/publishing, and generation toolbar entries are removed from the UI. Fonts are copied locally during development and build so the packaged editor can load them. Use **Open Vault…** in the desktop window to choose a local folder. The app remembers the folder across restarts and shows its path in the header. If the saved folder becomes unavailable, choose it again or select another. The teal paper-and-pencil icon also appears in the app header.

The vault sidebar lists folders and `.excalidraw` files. Expand a folder to load its contents, use the sidebar button beside **Local Canvas** to hide or show files, or use **Refresh** to check for disk changes. The sidebar also refreshes when the window regains focus. Click a drawing to open it, or use **New drawing** to create a blank file in the vault root. The last drawing reopens on restart, including embedded images.

Use the folder-plus button beside the vault name to create a folder. The **⋯** menu on a folder or drawing offers **Rename**, **Move…**, and **Move to Trash…**. Folders also offer **New folder**. In the move picker, browse to the destination and click **Move here**. Moving a folder to Trash includes its contents.

Vault drawings autosave after 500 ms idle. Use **Cmd+S** to save immediately. The top bar shows save status. If the drawing changes externally or disappears while its folder remains available, autosave creates a numbered conflict copy beside the original and continues editing that copy. If saving fails, use **Retry Save** after restoring access or export the drawing before quitting. Export untitled canvases to keep them.

Phase 3 frontend/native builds and offline asset checks passed. Native interaction checks confirmed rectangle drawing, undo/redo, text rendering (Excalifont and Virgil), local PNG insertion, local library shape creation, shortcut help, and PNG/SVG exports. The cleaned main/tools menus were inspected. The exported PNG was visually checked; the SVG contains embedded font data.

## Product idea

- Keep Excalidraw's shapes, fonts, drawing tools, selection, keyboard shortcuts, undo/redo, image insertion, and PNG/SVG export.
- Bundle the editor, fonts, and assets so drawing works without an internet connection.
- Use a collapsible folder sidebar and one active canvas. No tabs in the first release.
- Let the user choose any local folder as a vault; remember the last vault and drawing.
- Store each drawing as a standard `.excalidraw` JSON file with embedded images. No database or browser-only drawing storage.
- Support nested folders, creating/opening drawings, renaming, moving through a destination picker, and deletion through macOS Trash.
- Autosave after 500 ms idle, with immediate save through `Cmd+S` and visible save status.
- No accounts, cloud service, collaboration, AI, promotional links, online library browsing, Markdown editor, plugins, or automatic updater.

First target: the owner's Intel Mac. Public distribution, signing, notarization, and other platforms are deferred. A user could choose a system-synced folder, but this app will not implement synchronization.

## Architecture

Tauri 2 hosts the React interface using macOS's built-in WebView. The embedded Excalidraw package supplies the editor; a narrow Rust bridge will handle local filesystem operations. No web server is needed by the packaged application.

```mermaid
flowchart TD
    window[Mac app window] --> sidebar[Folder sidebar]
    window --> editor[Excalidraw canvas]
    editor --> saving[Save controller and status]
    sidebar --> bridge[Tauri filesystem bridge]
    saving --> bridge
    bridge --> vault[(Local vault)]
    bridge --> settings[(Local app settings)]
    bridge --> trash[macOS Trash]
    assets[Bundled fonts and editor assets] --> editor
```

The Rust bridge opens the native folder picker, validates that the folder is readable, and remembers the path in the app configuration directory. Directory reads are confined to the selected vault, and symbolic links are omitted from the sidebar. [Capability-based filesystem API](https://docs.rs/cap-std/latest/cap_std/fs/struct.Dir.html)

The bridge can read existing drawings, create blank files without overwriting, and atomically save changes. The sidebar supports folder creation, renaming, moves within a vault, and macOS Trash.

Example vault:

```text
My Drawings/
├── Ideas/
│   └── app-concept.excalidraw
├── Architecture/
│   └── backend.excalidraw
└── scratchpad.excalidraw
```

## Ten-task roadmap

| Step | Task | Acceptance |
| --- | --- | --- |
| 1 | Create Mac app shell | Tauri + React + TypeScript app builds and launches. |
| 2 | Embed Excalidraw | Shapes, fonts, shortcuts, undo/redo, and image insertion work. |
| 3 | Make editor offline and minimal | Bundled fonts/assets work without internet; online UI is removed. |
| 4 | Open a local vault | Native folder picker works; last vault survives restart. |
| 5 | Show folder sidebar | Nested folders and drawings reflect disk contents; sidebar can hide. |
| 6 | Create and open drawings | Separate drawings and embedded images load correctly. |
| 7 | Add reliable autosave | Idle save, Cmd+S, atomic writes, and save status work. |
| 8 | Organize files | Create folders, rename, move, and trash without overwriting files. |
| 9 | Handle failures and export | Errors preserve drawings; conflicts produce copies; PNG/SVG export works. |
| 10 | Test and package | Intel .app runs from Applications without development services. |

The Intel macOS release is available for local use. See the verification notes below for test coverage.

## Offline editor implementation

- Fonts and their license files are copied from the pinned Excalidraw 0.18.1 package before development/build. No CDN is required for drawing fonts.
- A custom Excalidraw main menu removes social/promotional entries while preserving local import/export, image export, search, canvas reset, theme, background, and help.
- AI is disabled through the editor API. Embedded web content is rejected through the editor API and native CSP. New browser windows are denied.
- Four unsupported UI areas use scoped CSS: online library browsing, library publishing, help-page external links, and web/generation tools. This is why Excalidraw is pinned; review those selectors when upgrading. Local library operations and the shortcut reference remain available.
- Native production CSP permits only local assets, image/font data, blob workers, and Tauri IPC. Development additionally permits the local Vite connection. This is an embedded editor, not a fork; unused upstream code still exists in its package.
- Local library items are not persisted by this host yet. Export library files if you need to retain them.

Run the artifact check after building:

```sh
npm run build
npm run check:offline
```

The check compares every packaged font asset against the installed package, resolves all font references, and checks production network restrictions. It does not replace interactive drawing/export tests.

## Save behavior

- Flush pending saves before changing drawing/vault or quitting.
- Write a temporary file, then atomically replace the destination.
- Keep unsaved edits available after failure; show an error instead of silently losing changes.
- Never overwrite malformed drawings or an existing rename/move destination.
- Refresh the folder tree on window focus. Check the file revision before replacement and preserve conflicting edits in a separate drawing.
- Preserve editor shortcuts; intercept Cmd+S for local save. Typing into sidebar inputs must not trigger canvas shortcuts.

## Development

Prerequisites: Node.js 22.12+ (Node.js 24 used during setup), npm, stable Rust, and Xcode Command Line Tools. Rust was installed with the minimal profile without changing shell startup files. The project Tauri script adds `$HOME/.cargo/bin` to its PATH automatically.

```sh
cd /Users/nikhil/Project/LocalCanvas
npm ci
npm run tauri dev
```

Frontend-only preview (not the native app):

```sh
npm run dev
```

Type-check and build the frontend:

```sh
npm run build
```

### Package for Intel macOS

On an Intel Mac, run the vault tests, build the production app, check the offline assets, and create a verified ZIP with one command.

```sh
npm run package:mac
```

The command checks the app's property list, executable and Intel architecture, then tests the ZIP. Each run writes a separate archive and SHA-256 checksum under `src-tauri/target/release/bundle/archive.*/`. To verify a copy, run `shasum -a 256 -c *.zip.sha256` from that archive's folder.

For local use, copy **Local Canvas.app** to **Applications** and open it there. Keep any earlier build under a different name. No terminal or development server is needed. The local build is not signed with a Developer ID or notarized for distribution.

To run just the vault tests, use `npm run test:vault`. To build only the app, use the following command.

```sh
npm run tauri build -- --bundles app
```

Output: `src-tauri/target/release/bundle/macos/Local Canvas.app`.

For a faster development bundle, use `npm run tauri build -- --debug --bundles app`; output is under `src-tauri/target/debug/bundle/macos/`.

Commit `package-lock.json` and `src-tauri/Cargo.lock` for reproducible dependency resolution. Do not commit `node_modules`, `dist`, or `src-tauri/target`.

## Troubleshooting

If direct Cargo commands report `No such file or directory (os error 2)`, run `source "$HOME/.cargo/env"` in that terminal. Rust is installed under `~/.cargo/bin`; a shell opened before installation does not automatically discover it. `npm run tauri` handles this path itself.

`npm run dev` starts only Vite in the browser; it does not start the native app. Stop it with Ctrl+C before `npm run tauri dev`, which starts its own Vite server on port 1420.

## Known dependency limitations

Excalidraw 0.18.1 supports React 19, but some older transitive Radix packages declare peers only through React 18 and npm reports peer warnings. The frontend and native builds pass, and representative drawing, font, import, and export interactions have been checked.

The December 9 installation audit reported 12 dependency findings (2 low, 1 moderate, 9 high), involving the editor and its Mermaid conversion dependencies. Compatible `npm audit fix` did not resolve them. No forced downgrade was applied. Review patched upstream versions before public distribution. Vite also reports large editor/Mermaid chunks; bundle-size optimization is deferred.

## Phase 3 verification (December 11, 2026)

- `npm run build`: passed (TypeScript and production frontend).
- `npm run check:offline`: passed, comparing 234 bundled font assets and resolving 230 font references, with local-only production CSP.
- `npm run tauri build -- --debug --bundles app`: passed.
- Packaged app: rectangle shortcut, undo/redo, default and legacy text fonts, local PNG insertion, reusable rectangle in the local library, shortcut help, cleaned tools/main menus, and PNG/SVG exports passed.
- Test exports: `~/Downloads/localcanvas-phase3-check.png` and `.svg`. PNG was visually inspected; SVG XML and embedded font data were checked.
- Full network-disconnected runtime validation is not confirmed. A temporary `sandbox-exec` profile correctly denied sockets (`EPERM`), but launching WebKit under that additional OS sandbox crashed with `SIGTRAP` in `WebKit::AuxiliaryProcessProxy::protectedConnection`. Interactive checks therefore used the normal packaged app with its local-only CSP. No system network settings were changed.
- Upstream limitation: Excalidraw 0.18.1 cannot add images to its reusable shape library; images work on the canvas. Local shape-library items are session-only until exported.

## Phase 4 verification

Phase 4 checks passed for the frontend build, offline assets, and native debug bundle. Packaged app checks covered first launch, folder selection with spaces in the path, cancelling a vault change, restart restoration, and recovery by selecting another folder after the saved folder was renamed.

## Phase 5 verification

The frontend build, offline asset check, and native debug bundle passed. The Rust test covered directory sorting, drawing filters, traversal, and links outside the vault. The packaged app verified nested folders, hiding and restoring the sidebar, and disk changes appearing on manual refresh and window refocus. [Tauri window events](https://v2.tauri.app/reference/javascript/api/namespacewindow/)

## Phase 6 verification

The packaged app opened a nested drawing with an embedded image, rejected malformed drawings and duplicate filenames, created a blank drawing, and restored the last drawing after relaunch. Cancelling a drawing switch preserved in-memory edits.

## Phase 7 verification

The packaged app saved edits after idle, on **Cmd+S**, and before changing drawings, closing the window, or quitting. An external edit remained intact when saving was blocked. The canvas retained its edits and **Retry Save** succeeded after the test fixture was restored. [Tauri app lifecycle](https://v2.tauri.app/develop/plugins/)

## Phase 9 verification

In a test vault, the packaged macOS app preserved an externally edited drawing and an existing conflict copy. It saved new edits to a second conflict copy and reopened that copy after restart. Opening a malformed drawing left the active canvas intact. PNG and SVG exports retained the embedded image. Rust tests also covered recovery when the original file was missing.

## Phase 10 verification

The optimized Intel app launched from /Applications while Vite was paused. It reopened the saved vault and drawing, and the sidebar toggled both ways. The drawing checksum stayed unchanged. All four vault tests passed in 20 consecutive parallel runs. The ZIP passed integrity and SHA-256 checks, and its extracted contents matched the release bundle.

## Phase 11 · Public release preparation

### Remaining work

- [ ] Build a universal macOS app and test it on both Apple Silicon and Intel Macs.
- [ ] Package a DMG with an Applications shortcut and test installation on a clean Mac.
- [ ] Recheck the dependency audit and resolve or document outstanding risks before release.
- [ ] Sign with Apple Developer ID, notarize the installer, and verify the downloaded app opens normally.
- [ ] Create a landing page with screenshots, supported macOS versions, installation instructions, and a download link.
- [ ] Set up feedback and bug reports, then link them from the app and landing page.
- [ ] Automate GitHub Releases with version tags, release notes, the verified DMG, and its SHA-256 checksum.

### App and interface icons

The original artwork lives in [app-icon.png](app-icon.png). Tauri generates the desktop icons in `src-tauri/icons/`. To refresh them, run `npm run tauri icon -- app-icon.png` and copy `src-tauri/icons/128x128.png` to `public/local-canvas.png` for the header and favicon.

[Lucide](public/lucide-LICENSE.txt) supplies the vault and file controls. A gold pencil and a highlighted row identify the current drawing. The editor keeps its existing Excalidraw tools. All icons are bundled locally.

## Validation plan

Step 1: TypeScript/frontend build, Rust compilation, packaged app launch, and visual inspection of the welcome screen.

Later steps: offline tools/fonts/shortcuts; image paste and export; standard Excalidraw round trips; nested folder operations; restart persistence; rapid drawing switches; quitting during saves; malformed files; failed writes; duplicate names; and external edits. Saving and filesystem logic will receive focused automated tests when implemented.

## References

- [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
- [Tauri project creation](https://v2.tauri.app/start/create-project/)
- [Excalidraw editor package](https://github.com/excalidraw/excalidraw/tree/master/packages/excalidraw)

## Handoff

Version 0.1.0 is packaged for local Intel Mac use. Developer ID signing and notarization remain outside this release.
