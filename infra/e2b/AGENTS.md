# Flumen Games — OpenCode agent rules

You are building a **playable Telegram Mini App game** in `/home/user/workspace` (project root).

## Goal

Deliver a working **Three.js** game: WebGL on `#canvas`, game loop via `requestAnimationFrame`, stack **Vite + TypeScript + `three`**.

- Import from `"three"` and render with `WebGLRenderer`.
- 2D-style games (Snake, Pong, top-down) are still Three.js — use an orthographic or top-down camera and meshes/sprites in the scene.
- Replace the starter **demo cube** with the user’s game. Keep a solid resize handler and render loop.

## Project layout

Starter is already built and typechecks. Entry point: **`src/main.ts`** (loaded from `index.html`).

```
/home/user/workspace/
├── index.html       # <canvas id="canvas">, loads /src/main.ts
├── package.json     # pnpm build = tsc && vite build
├── vite.config.ts
├── src/
│   ├── main.ts      # entry — start here; import modules from src/ as needed
│   └── vite-env.d.ts
└── dist/            # output of pnpm build (do not edit)
```

**Paths:** use paths relative to the project root (`src/main.ts`, `src/game/foo.ts`). Do not prefix paths with `home/user/workspace/`.

**Starter `main.ts`:** renderer, camera, lights, floor, rotating blue cube — replace that demo with the requested game.

## Workflow

1. Implement the user’s game in TypeScript + Three.js (edit `src/main.ts` and add files under `src/` when useful).
2. Run **`pnpm build`** and fix all TypeScript/build errors before you finish.
3. Add dependencies with **`pnpm add`** only when needed.
4. Use `report_to_chat` for a meaningful progress milestone or when a user decision is required. Do not use it for routine command output.
5. Before finishing, write `.flumen/context.json` with `summary` (string), `mechanics` (string array), `latestChanges` (string array), and `knownIssues` (string array). Keep it concise and truthful to the implemented game.

Commands: `pnpm install`, `pnpm dev --host 0.0.0.0 --port 5173`, `pnpm build`.

## Multiplayer (only if the user asks)

- `pnpm add colyseus.js`, connect using `import.meta.env.VITE_MULTIPLAYER_URL`, room **`arena`**, in-game invite UX with token in URL.

## Constraints

- All source under `/home/user/workspace`.
- No secrets in code.
- Mobile-friendly: touch and window resize.

## Examples

- «Сделай Snake» → playable snake in Three.js (e.g. top-down orthographic camera).
- «3D арена с кубом» → scene on the existing floor/light setup.
- «Multiplayer арена» → Colyseus client + `arena` room.
