# Compas — Plan v0.2

## Status

All milestones are done and live at https://fsoftt.github.io/compas/ (landing) and /compas/app/ (app).

| Milestone | Scope | PR |
|---|---|---|
| M0 | Scaffold, PWA, i18n, theme, storage, CI and deploy | #1 |
| M1 | Formation editor | #2 |
| M2 | Animation and timeline | #3 |
| M3 | Music sync | #4 |
| M4 | Coordinate sheets (PDF) and `.compas` files | #5 |
| Phase 2: collisions and templates | Collision detection, shape templates, optimal assignment | #7 |
| Phase 2: share and 3D | Share by link, read-only viewer, 3D view | #6 |
| Final polish | Templates inside `.compas`, switches, read-only banner, viewer language, 3D foot camera, docs and landing gallery | #8 |

## Future ideas

- Real-time collaboration (several directors editing one show).
- Audio stems and drill counts derived from MIDI.
- Printable dot books (small pocket pages with the next sets).
- Props and color guard equipment (flags, rifles, large props) with their own paths.
- Multi-show seasons: shared performer rosters and reusable sections across shows.
- iOS testing on real devices (Safari audio, OPFS and PWA install behaviour).
- Real-GPU 3D performance check (all measurements so far used software rendering).
- Optional cloud sync with end-to-end encryption.

---

Compas is an open source editor for marching band choreography (drill). It runs as a PWA on GitHub Pages and works offline. It is inspired by OpenMarch. The difference: it runs in the browser on any device, phone included, and is made for parades as well as fields.

## Decisions

| Topic | Decision |
|---|---|
| Venues | Street parade, football field, free stage/arena (configurable size) |
| Storage | Local (IndexedDB + OPFS for audio), export/import `.compas` file. No server. |
| Stack | Svelte 5 + Vite + TypeScript, Canvas 2D, vite-plugin-pwa |
| Language | Spanish (default) + English |
| Devices | Full editing by touch on phone, plus mouse/keyboard on PC/tablet |
| Hosting | GitHub Pages, deploy by GitHub Actions |
| License | MIT |

## Data model (first version)

- **Project**: name, venue, performers, sets, music, settings.
- **Venue**: `street` (width, route length; the formation is relative to a moving block), `field` (football, standard markings), `stage` (width × depth). Unit: steps (8 to 5) with meter conversion.
- **Performer**: id, label (e.g. T3), instrument, section, color.
- **Set**: id, name, counts to arrive, start measure, positions `{performerId: {x, y}}`, path type per performer (straight / curve).
- **Music**: audio file (local), tempo map (BPM changes, time signatures, measure timestamps).

Everything is in one JSON document. The `.compas` file is a zip with `project.json` and the audio.

## Milestones

### M0 — Scaffold
- Public repo, Svelte + Vite + TS, ESLint/Prettier, Vitest.
- PWA: manifest, icons, service worker, offline.
- i18n (es/en), theme (dark by default, bright colors).
- GitHub Actions: test + build + deploy to Pages.
- Storage layer: IndexedDB for projects, OPFS for audio. All IO async.

### M1 — Formation editor
- Venue renderers: street, football field, stage, with a grid.
- Add performers by section and instrument; colors and labels.
- Select, multiselect (lasso; long-press on touch), drag, rotate, scale, align, distribute.
- Shape tools: line, block, arc, circle.
- Pan and zoom (pinch on phone, wheel on PC).
- Sets list: add, duplicate, reorder, rename.
- Undo/redo.
- Phone UI: bottom toolbar, bottom sheets for properties, large touch targets.

### M2 — Animation
- Interpolation between sets per count (straight and curved paths).
- Timeline with sets and counts; scrubber; play/pause; speed.
- Show paths and ghosts of the previous/next set.

### M3 — Music sync
- Load an audio file (stays on the device).
- Tempo map: BPM, tap tempo, time-signature changes, mark measures on the waveform.
- Playback follows the music; sets start on measures.

### M4 — Sheets and files
- Coordinate sheet per performer (PDF): position at each set, counts, path.
- Overview PDF of every set.
- Export/import `.compas`; autosave.

### Phase 2 — Extras
- Collision detection: warn about steps that are too long and performers that cross.
- Shape templates: letters, stars, logos; automatic assignment of performers to points with minimal travel.
- Share by link: read-only, project encoded in the URL (no audio); each musician selects their own dot.
- 3D view (Threlte/three.js): from the stands, drone, or performer point of view.

## Risks

- Touch editing on a small screen: design the phone UI first, then expand to desktop.
- Large audio files on phone: OPFS + streaming playback; no audio in share links.
- Street parade model is new (OpenMarch is field-only): validate with a real parade routine early.

## Next step

Collect feedback from real rehearsals and pick from the future ideas above.
