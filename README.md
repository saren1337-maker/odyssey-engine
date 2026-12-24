# Odyssey Engine — Local Game Toolkit (3D)

A local game engine and toolset in the style of classic BioWare RPG toolkits. All code, text, art and names are original. The app is built with React 19, TypeScript and Vite. The 3D world uses a hand-written WebGL2 renderer, with no 3D library.

## Run it

Needs Node.js 20 or newer and npm.

```bash
npm ci
npm run dev       # http://localhost:3000
npm run build     # typecheck and production build into dist/
npm run preview   # serve the build on http://localhost:4173
npx tsc --noEmit  # typecheck only
```

There is no backend. Modules and saves live in the browser's local storage.

## Start a new project from this repository

This repository is a GitHub template. On GitHub, press **Use this template** to make your own copy.

In Freebuff, press **New project**, then **GitHub**. Pick this repository and press **Use repository**. Freebuff then opens a new workspace with the engine source and the sample module.

The built-in Freebuff **Template** picker has a fixed list. It cannot list this engine. Use the GitHub route to start a new project with it.

## What is in the app

- **Toolset** — 3D stage; Select, Paint, Raise, Lower and Block tile tools; place and drag objects; undo and redo (buttons or Ctrl+Z / Ctrl+Shift+Z); Inspector; script editor; conversations; 2DA tables; module library; `.odyssey.json` export and import.
- **Playtest** — full 3D play; orbit, pan and zoom camera; click movement and interaction; dialogue; quests and journal; turn-based combat; quick save (F5) and quick load (F9); minimap.
- **Sample module** — "The Silent Beacon": areas Saltwind Landing and The Beacon Vault, 14 scripts, 2 dialogues, 19 templates.

## Files to read first

| File | Role |
| --- | --- |
| `src/engine/glcore.ts` | WebGL2 core: matrix math, mesh batch, shaders, renderer, adaptive scene resolution. |
| `src/engine/render3d.ts` | Orbit camera, 3D picking, procedural terrain, water, props, creatures, 2D overlay, `Stage3D`. |
| `src/engine/runtime.ts` | Game runtime: rules, combat, scripting, dialogue, save snapshots. |
| `src/engine/script.ts` | Script language: lexer, parser, compiler, interpreter. |
| `src/engine/sample.ts` | Builds the sample module (areas, blueprints, scripts, dialogues, tables). |
| `src/engine/storage.ts` | Local storage keys and `.odyssey.json` helpers. |
| `src/components/ToolsetCanvas.tsx` | 3D toolset view and editing input. |
| `src/components/PlayView.tsx` | 3D playtest view, HUD and controls. |
| `src/App.tsx`, `ModuleModals.tsx`, `Sidebar.tsx`, `Inspector.tsx`, `Dock.tsx`, `CodeEditor.tsx` | App shell and panels. |
| `src/engine/render.ts` | Old 2D renderer, kept but not imported by the app. |

## Use this engine for a new game

1. Rename the app: `package.json` (`name`), `index.html` (`<title>`), and the brand text in `src/App.tsx` (search for "ODYSSEY"). The playtest heading is in `src/components/PlayView.tsx`.
2. Rename or replace the game content. The easiest way is in the running app: Module Library → New Module, then rename your module and areas, or use the sample as a starting point. To change the built-in sample, edit `src/engine/sample.ts`.
3. Keep the 3D engine in `src/engine/glcore.ts` and `src/engine/render3d.ts`. Both toolset and playtest use it.
4. Use original code, text and assets only. Do not copy BioWare code, assets or trademarks.

## Data and formats

- Local storage keys: `odyssey.index.v1` (module index), `odyssey.module.v1.<id>` (one module), `odyssey.saves.v1.<id>` (up to 12 playtest saves).
- Export/import files use the `.odyssey.json` extension. The format is `"odyssey-module"`, version `1`.
- World coordinates: X = east, Y = up, Z = south (tile Y). One tile is 1 unit. One height level is 1.15 units.
- Default 3D camera: yaw -0.62, pitch 0.78, field of view 42 degrees.

## Camera and keys

- **Toolset:** left-drag empty ground or middle-drag pans, right-drag orbits, wheel zooms. Orbit Left/Right and Fit buttons are on the canvas.
- **Playtest:** left-drag orbits around the party, right/middle-drag pans, wheel zooms. F5 quick save, F9 quick load, C center, Space pause, H medpac, J journal, 1–9 select party member.

## Checks before you hand work back

```bash
npx tsc --noEmit
npm run build
```
