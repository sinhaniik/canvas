<img src="public/local-canvas.png" alt="" width="80" />

# Local Canvas

Draw diagrams offline on your Mac with [Excalidraw](https://excalidraw.com/). Local Canvas saves each drawing as a standard `.excalidraw` file in a folder you choose. No account or cloud service required.

**Current build** — Version 0.1.0 is tested on Intel Macs. It’s unsigned and intended for local testing.

## Start drawing

1. Open **Local Canvas** and click **Open Vault…**. A vault is a folder on your Mac where you keep drawings.
2. Click **New file**, enter a name, and click **Create**.
3. Start drawing. Changes save automatically after a short pause. Press **⌘S** to save immediately.

Autosave applies to drawings in a vault. Export an untitled canvas before closing it.

## Organize and share

- **Create a folder** — Click **New folder** in the sidebar.
- **Create inside a folder** — Right-click the folder or click **⋯**, then choose **New file** or **New folder**.
- **Rename or move** — Open **⋯** beside a file or folder. Choose **Rename**, **Move…**, or **Move to Trash…**.
- **Share a drawing** — Export a PNG or SVG from the canvas menu, or send the editable `.excalidraw` file.

If another app changes a drawing while you edit it, Local Canvas saves your edits in a numbered conflict copy and keeps the original.

## Run from source

Install Node.js 22.12 or later, npm, stable Rust, and Xcode Command Line Tools. Then run these commands from the project folder.

```sh
npm ci
npm run tauri dev
```

Use `npm run tauri dev` for the desktop app. `npm run dev` opens only the browser preview.

## Build the Mac app

On an Intel Mac, run `npm run package:mac` to test the vault, build the app, check offline assets, and create a ZIP with a checksum.

Copy `src-tauri/target/release/bundle/macos/Local Canvas.app` to **Applications**. You can then open it without a terminal.

## Before public release

- [ ] Test a universal build on Apple Silicon and Intel Macs.
- [ ] Review dependency security findings.
- [ ] Build, sign, notarize, and test the DMG installer.
- [ ] Prepare a download page and a way to send feedback or report bugs.
- [ ] Automate GitHub Releases with release notes and checksums.

[Development notes and past test results](docs/development-notes.md)
