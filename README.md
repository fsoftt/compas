# Compas

Open source marching band drill (choreography) editor. It runs in the browser as a PWA, works offline, and is made for parades as well as football fields and stages. Inspired by [OpenMarch](https://www.openmarch.com).

- Website: https://fsoftt.github.io/compas/
- App: https://fsoftt.github.io/compas/app/
- Plan and milestones: [PLAN.md](PLAN.md)

## Development

Requires Node 20+.

```
npm ci
npm run dev        # app dev server (http://localhost:5173/compas/app/)
npm run build      # builds app into dist/app and the landing page into dist/
npm run preview    # serves dist at http://localhost:4173/compas/
npm test           # unit tests (Vitest)
npm run test:e2e   # end to end (Playwright, builds first)
npm run lint
```

First time for e2e: `npx playwright install chromium`.

## License

MIT
