# ribbon-lab

Interactive silver fiber-particle ribbon built with Vite, TypeScript, Three.js (WebGL2 + `GPUComputationRenderer`), and `lil-gui`.

## Running

```sh
npm install
npm run dev
```

Production type-check and build:

```sh
npm run build
npm run preview
```

## Key Controls

- **Pointer (mouse / touch)**: Disturbs fibers with fluid drag, wake swirl, radial push, curl-noise turbulence, and Z-scatter.
- **`D`** (or `?dev` in URL): Toggle the `lil-gui` tuning panel (Interaction, Look, Overlay, Debug, Copy config JSON, Reset).
- **`O`**: Toggle the reference image overlay (`ribbon-silver.webp`) at the exact ribbon placement (`normal` / `difference` blend modes and opacity available in the dev panel).
