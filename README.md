# Compas

Open source marching band drill (choreography) editor. It runs in the browser as a PWA, works offline, and is made for parades as well as football fields and stages. Inspired by [OpenMarch](https://www.openmarch.com).

- Website: https://fsoftt.github.io/compas/
- App: https://fsoftt.github.io/compas/app/
- Plan, status and future ideas: [PLAN.md](PLAN.md)

![Editor on a football field](docs/screenshots/editor-field.png)

## Features

**Venues**

- Street parade (width and route length), football field and free stage (any size). Units are steps, with meter readouts and yard-line coordinates on the field.

**Editor (phone first, mouse and keyboard too)**

- Add performers by section and instrument, with colors and labels.
- Select (tap, lasso, multi-select), drag, rotate, scale, align and distribute. Snap to grid, undo/redo.
- Shape tools: line, block, arc and circle, with optimal assignment of performers to points (least walking, no crossings).
- Shape templates: star, heart, diamond, cross, spiral, wedge, concentric circles, letters A-Z, digits and free text, plus your own saved formations.
- Sets: add, duplicate, reorder, rename. Straight or curved paths per performer.
- Pan and zoom with pinch or wheel; automatic rotation of long venues on a portrait phone.

**Animation and music**

- Per-count interpolation between sets, scrubber, speed control, trails and ghosts of the neighbouring sets.
- Load a local audio file (it never leaves the device), set the tempo map (BPM changes, time signatures, tap tempo), mark the first beat on the waveform and align sets to measures. Playback follows the music, with a count-in click.

**Checks**

- Collision review: steps that are too long, performers that cross or overlap, and performers outside the venue, with suggested fixes. It runs in a worker while you edit.

**3D view**

- From the stands, a drone, on foot (first person, looking where the performer walks) or a free camera.
- Performers are drawn as marching band members with their own instrument (trumpet, trombone, baritone, sousaphone, sax, clarinet, flute, lyre, snare, bass drum, cymbals, tenors, color guard flag, baton twirler and drum major), in their section colour. They march in step with the counts (knees up while marking time) and wave their flags. Optional name labels; reduced motion keeps them still.

**Sharing and files**

- Read-only share link (the show is inside the URL fragment; no server). Optional QR code, per-performer links ("open on my dot"), names can be left out. The viewer opens in the director's language and can switch it.
- `.compas` files (zip) with the project, optionally the music and your custom shape templates.
- PDF coordinate sheets per performer, per section or for everybody, and an overview PDF of every set. Letter or A4.

**Platform**

- Spanish and English, dark and light themes, installable, fully offline after the first visit. No accounts, no analytics. Local storage only (IndexedDB for projects, OPFS for audio).

## Screenshots

| Editor (field)                               | Phone                                       | 3D view                             |
| -------------------------------------------- | ------------------------------------------- | ----------------------------------- |
| ![Editor](docs/screenshots/editor-field.png) | ![Phone](docs/screenshots/phone-editor.png) | ![3D](docs/screenshots/view-3d.png) |

| Collision review                       | Templates                                    | Share viewer                           |
| -------------------------------------- | -------------------------------------------- | -------------------------------------- |
| ![Review](docs/screenshots/review.png) | ![Templates](docs/screenshots/templates.png) | ![Viewer](docs/screenshots/viewer.png) |

## Development

Requires Node 20+ (CI uses 22).

```
npm ci
npm run dev        # app dev server (http://localhost:5173/compas/app/)
npm run build      # builds the app into dist/app and the landing page into dist/
npm run preview    # serves dist at http://localhost:4173/compas/
npm test           # unit tests (Vitest)
npm run test:e2e   # end to end (Playwright, builds first)
npm run lint       # ESLint + svelte-check
npm run format     # Prettier
npm run icons      # regenerates the PWA icons
```

First time for e2e: `npx playwright install chromium`.

## Architecture

Svelte 5 + TypeScript + Vite. Canvas 2D for the editor, three.js for the 3D view (loaded on demand), `pdf-lib` for PDFs, `fflate` for zips, `idb` for IndexedDB, `vite-plugin-pwa` for the service worker.

```
app/                    Vite root (base /compas/app/)
  src/
    main.ts, App.svelte   entry, hash router
    screens/              Home, Editor, Viewer, Settings and dialogs (export, import, share, sheets)
    editor/               tool sheets (shapes, templates, review, music, view), transport, venue SVG/canvas bits, 3D host
    lib/
      model.ts            project types, schema version and migrations
      geometry, coords, snap, shapes, templates, assign, animation, tempo, collisions ...  pure logic (unit tested)
      editorState.svelte.ts  editor store: selection, undo/redo history, playback clock
      venueRenderer.ts, sceneRenderer.ts  Canvas 2D drawing
      view3d/             three.js scene, procedural figures and instruments (figureGeometry.ts), camera and pose maths (cameraRig.ts, figurePose.ts are pure and tested)
      compasFile.ts       .compas pack/unpack, validation and sanitizing
      shareCodec.ts       share-link encoder/decoder
      sheets.ts, exportPdf.ts  coordinate sheets and overview PDFs
      storage.ts, opfs.ts, audioStore.ts  persistence
      locales/            es.ts, en.ts (a unit test keeps the keys in parity)
    *.worker.ts           see below
  public/               icons, favicon
site/                   landing page (plain HTML/CSS/JS, copied to dist/)
e2e/                    Playwright specs (desktop, Pixel 7 and clock-sync projects)
scripts/                build-site, local static server, icon and fixture generators
```

**Workers.** Heavy work stays off the UI thread: `analysis.worker.ts` (collision analysis, fix suggestions, assignment), `files.worker.ts` (PDF generation, `.compas` zip/unzip, with progress and cancel) and `audio.worker.ts` (waveform peaks). All IO is asynchronous.

**Storage.** IndexedDB database `compas`: `projects` (one JSON document each, autosaved), `peaks` (waveform cache), `templates` (your shape templates) and `blobs` (audio fallback). Audio files live in OPFS (`compas-files`) when available. Nothing is sent to a server.

### `.compas` file format

A zip with:

- `project.json`: `{ "format": "compas", "version": <schema>, "project": { ... } }`. A bare project object is accepted too.
- `audio/<file>` (optional): the music, stored uncompressed.
- `templates.json` (optional): `{ "format": "compas", "templates": [ ... ] }`, your custom shape templates. On import they are sanitized, size-capped (200 templates, 2000 points) and merged into the local store, skipping ids or names that already exist.

Imports are defensive: size caps on the archive, the unzipped total and the JSON, a limit on entries, prototype-pollution keys stripped, every field clamped. A newer schema version is refused with a clear message.

### Share link format

`https://fsoftt.github.io/compas/app/#/v/<data>[?p=p<index>]`

The fragment never reaches a server. `<data>` is base64url of a deflated binary: a format byte, a varint header length, a JSON header (venue, set names and counts, sections, performers, curve control points, tempo map, optional audio hint, director language `l`, names-left-out flag `x`), then zigzag varints with every position in 1/8 step as a delta against the previous set. Music is never included; the viewer can load a local file. Links over about 4000 characters show a warning (some apps cut long links); the QR code is offered only for short links. The decoder validates everything and caps allocations. Older links keep working: every new header field is optional.

**Per-performer links (format 2).** For big shows (a 200 x 20 link is over 7000 characters) the share dialog leads with one short link per person (about 750 characters): that person's path travels at full precision (1/1000 step, every set, counts, holds, curves, tempo map, name, label, instrument) so their sheet matches the director's, while the nearest bandmates that fit the size budget are rounded to whole steps and the rest are left out (the viewer says so). "Copy all" produces `T1 · Ana: <link>` lines for a group chat.

### Student mode (`.compas` in the viewer)

A `.compas` can be opened read only instead of imported: "Abrir archivo de coreografia" on Home, the Android share sheet (manifest `share_target`, handled by `public/share-target-sw.js`, installed PWA only), or drag and drop / the desktop file handler, which ask "Ver como alumno" or "Importar para editar". Files exported with "Para alumnos" carry `"mode": "viewer"` in `project.json`, a hint that makes the viewer the default choice. The viewer keeps the show, with its audio in OPFS, under "Shows recibidos" (own IndexedDB store, removable), apart from editable projects.

## Testing

- `npm test`: unit tests (geometry, snapping, animation, tempo, collisions, assignment, file and share codecs, sanitizing, i18n key parity, PDFs, jobs and storage with `fake-indexeddb`).
- `npm run test:e2e`: Playwright on Chromium with a desktop profile and a Pixel 7 profile (touch), covering every milestone, real touch gestures over CDP, offline mode, file round trips, share links and the 3D view. A separate `sync-*` project measures audio and animation clock sync after the rest.
- CI runs lint, unit and end-to-end tests on every pull request; pushing to `main` deploys to GitHub Pages.
- Accessibility rules enforced by the tests and the design: contrast of at least 4.5:1, touch targets of at least 44px, `prefers-reduced-motion` respected.

## License

MIT, see [LICENSE](LICENSE).
