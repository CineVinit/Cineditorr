# CineEditor — Windows Desktop Build Guide (Tauri 2)

This guide covers building the native **CineEditor** Windows desktop application (`CineEditor.exe`, `.msi`, and NSIS `-setup.exe`) from this repository using **Tauri 2 + Rust + WebView2**.

---

## 1. Important Build Status & Environment Note

- The **Tauri 2 configuration, Rust backend (`src-tauri/`), scoped capabilities, multi-size Windows icons (`icon.ico`), React/TypeScript native bridge (`src/desktop/tauriBridge.ts`), and GitHub Actions cloud build workflow** are complete in this repository.
- Because the AI Studio cloud sandbox runs Linux **without `rustc` / `cargo`**, the actual Windows `.exe` / `.msi` binary **must be compiled on Windows** — either automatically via the included GitHub Actions `windows-latest` workflow or locally on a Windows PC.

---

## 2. Option A — Cloud Build via GitHub Actions (Recommended, No Local Setup)

1. Push this repository to GitHub.
2. Open **Actions → Build Windows Desktop App**.
3. Click **Run workflow** (or push to `main` / tag `v0.1.0`).
4. When the job finishes, download the artifacts:
   - **`CineEditor-windows-x64-exe`** — standalone `CineEditor.exe`
   - **`CineEditor-windows-x64-installers`** — `.msi` and NSIS `-setup.exe` installers

---

## 3. Option B — Local Build on Windows 10/11

### Prerequisites

1. **Node.js 22 LTS** — <https://nodejs.org/>
2. **Rust (`x86_64-pc-windows-msvc`)** via `rustup` — <https://rustup.rs/>
3. **Visual Studio Build Tools 2022** with the **"Desktop development with C++"** workload selected (MSVC v143 + Windows 10/11 SDK)
4. **WebView2 Runtime** (pre-installed on Windows 11; install Evergreen Runtime if on an older Windows 10 image)
5. **Optional:** `ffmpeg` and `ffprobe` on `PATH` for faster native metadata probing and low-end proxy transcoding (`-threads 2 -deadline realtime -cpu-used 8`). CineEditor works without them by falling back to WebView2's built-in media decoder.

### Commands (PowerShell)

```powershell
# Install frontend & Tauri CLI dependencies
npm install

# Run CineEditor in native desktop dev mode
npm run tauri:dev

# Type-check, build frontend, and compile release Windows EXE + MSI + NSIS
npm run lint
npm run tauri:build
```

### Output Locations

After `npm run tauri:build` completes:

| Artifact | Path | Purpose |
| --- | --- | --- |
| **Executable** | `src-tauri/target/release/CineEditor.exe` | Native Windows app binary (WebView2 shell + Rust backend) |
| **MSI Installer** | `src-tauri/target/release/bundle/msi/CineEditor_0.1.0_x64_en-US.msi` | Standard Windows Installer package (registers `.cineproj` file association) |
| **NSIS Installer** | `src-tauri/target/release/bundle/nsis/CineEditor_0.1.0_x64-setup.exe` | Lightweight user installer with Start Menu & Desktop shortcuts |

> **EXE vs Installer vs Portable:**
> - **NSIS `-setup.exe` / `.msi`:** Recommended for end users — installs shortcuts, uninstall entry, and `.cineproj` double-click file association.
> - **`CineEditor.exe`:** The compiled desktop executable. Running it directly works on machines that already have Microsoft Edge WebView2 Runtime (built into Windows 11).

---

## 4. Architecture & Security Summary

- **Frontend:** Existing React 19 + TypeScript + Vite 8 + Tailwind CSS 4 editor preserved as-is, communicating with Rust via `src/desktop/tauriBridge.ts`.
- **Dual-Mode Compatibility:** Every native call is guarded by `isTauriDesktop()`, so the app runs cleanly both inside `CineEditor.exe` and in a normal web browser preview.
- **Least-Privilege Security:**
  - `assetProtocol.scope` starts **empty (`[]`)** in `src-tauri/tauri.conf.json`. Local media files are allow-listed only when explicitly picked by the user or verified from an opened `.cineproj` file (with extension validation).
  - No unrestricted Tauri filesystem plugin is enabled.
  - Project/autosave/settings writes use **atomic temp-file + rename** to prevent corrupt files on sudden shutdown.
  - Proxy deletion sanitizes single filenames (`sanitize_single_filename`) to prevent path traversal.
  - Optional `ffprobe`/`ffmpeg` invocations pass argument arrays directly (never through a shell).
- **Low-End Hardware Tuning (Intel Celeron N3150 / 4 GB DDR3):**
  - Imported videos stream directly from SSD via Tauri's asset protocol instead of cloning whole files into RAM.
  - Exports stream to disk in **2 MB chunks** (`begin_export_write` / `append_export_chunk` / `finish_export_write`), avoiding double-buffering full video binaries in memory.
  - Rust release profile uses `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, and `strip = true`.

---

## 5. Honest Feature Status

| Feature | Status | Notes |
| --- | --- | --- |
| Multi-track timeline, preview, direct selection, multi-select | Implemented | Preserved from existing editor |
| Universal diamond keyframes, easing, Keyframe Studio | Implemented | Preserved from existing editor |
| Transform, crop, chroma key, color adjustments, transitions | Implemented | Preserved from existing editor |
| Custom corner rounding & curved border tool | Implemented | Preserved from existing editor |
| Typography Studio, font manager, SRT/VTT import | Implemented | Preserved from existing editor |
| Custom export resolutions, presets, aspect lock | Implemented | Preserved from existing editor |
| Native Windows open/save/import dialogs | Implemented | Via `tauri-plugin-dialog` |
| Native `.cineproj` association & auto-relink via `sourcePath` | Implemented | Verified on desktop open/launch |
| Native autosave & app settings storage | Implemented | Atomic writes in `app_data_dir` |
| Streaming chunked export save to disk | Implemented | 2 MB slices via Rust IPC |
| Native window title dirty indicator & `F11` fullscreen | Implemented | Synced from `App.tsx` |
| Optional native `ffprobe` probe / `ffmpeg` proxy CLI | Implemented | Falls back to WebView2 if absent |
| H.264/MP4 native FFmpeg timeline export pipeline | Future work | Current export encodes via WebView2 `MediaRecorder` (MP4 if supported, else WebM) |
| Frame Extractor tool | Implemented | Browser/WebView2 canvas + BMP/PNG/JPG/WebP + ZIP batch; desktop adds native folder save & optional FFmpeg `extract_frame_ffmpeg` |
| Thumbnail Maker tool | Implemented | Editable layered `.cinethumb` projects, 9 templates, Typography Studio fonts, enhancements, PNG/JPG/WebP/BMP export |
| Code signing / auto-updater | Future work | Add Authenticode cert & `tauri-plugin-updater` for public release |
