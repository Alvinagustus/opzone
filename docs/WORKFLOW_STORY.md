# OpZone: the map-first redesign

In the JetBrains Air session attached to PyCharm, Junie traced the controls in `app/index.html` to their TypeScript handlers before moving them. The existing renderer uses the canvas bounds for pointer input, so the desktop stage gets at least 60% of the width while the canvas stays square. The coverage bar reads the same `deniedPercent` as the number beside it, including during drags.

## What the previews caught

The original page put the canvas 1,179 px down at a measured width of 943 px. The PyCharm browser tab closed after that inspection and would not reopen. With permission, Junie switched to local headless checks against Vite. The first phone capture showed the map but put the solver below the utility list. Moving the solver directly under coverage brought both into the first 390 x 844 viewport without horizontal overflow. Tighter spacing at 1280 x 720 brought the last wall selector back into view.

The map and solver fit at 1440 x 900 and 390 x 844. The headless checks registered responses to clicks on the solver and counter drawer at both sizes. They did not exercise clipboard access or file downloads. No test changes were needed for the redesign.

## Files changed in this pass

- Layout, type and identity: `app/index.html`, `app/src/styles.css`, `app/public/favicon.svg`, `app/package.json`, `app/package-lock.json`.
- View bindings and copy: `app/src/app.ts`, `app/src/components/controls.ts`, `app/src/components/stats-panel.ts`, `app/src/components/counter-drawer.ts`.
- Map styling: `app/src/theme.ts`, `app/src/canvas/draw.ts`, `app/src/canvas/minimap-image.ts`.
- Session record: `docs/WORKFLOW_STORY.md`.

Earlier review edits were already present, including changes in `pipeline/`. This pass did not edit the pipeline, data bundles, solver, geometry or tests.

## Verification

All five commands exited 0 during the redesign pass (PowerShell ran npm with `--prefix app`, pytest with the Python 3.14 virtual environment reported by PyCharm, and the two shell scripts separately with Git Bash). Subsequent feature additions (VCT/GC circuit filter, Counter Drawer aggregate summary, shareable URL state, PNG export, and Python 3.11–3.13 `zstandard` fallback) expanded the frontend suite to **145 Vitest tests across 7 files** while keeping all **31 pytest tests** and both guardrails passing.

<details>
<summary>Redesign pass verification log: 139 Vitest tests, production build, 31 pytest tests and both guardrails (now 145 Vitest tests across 7 files)</summary>

`npm test` in `app/`

```text
> opzone-app@1.0.0 test
> vitest run


 RUN  v5.1.2 opzone/app

 ✓ tests/callout-layout.test.ts (16 tests) 22ms
 ✓ tests/hit-test.test.ts (22 tests) 11ms
 ✓ tests/sandbox.test.ts (23 tests) 18ms
 ✓ tests/filters-and-brief.test.ts (25 tests) 31ms
 ✓ tests/geometry.test.ts (30 tests) 167ms
 ✓ tests/bundle-parity.test.ts (23 tests) 1912ms
   ✓ Auto-Solver parity matrix against the Python reference (3)
     ✓ matches the reference loop on every real slice, radius and k 988ms

 Test Files  6 passed (6)
      Tests  139 passed (139)
   Start at  11:49:06
   Duration  2.27s (tests 74%, transform 16%, import 8%, worker 1%)
```

`npm run build` in `app/`

```text
> opzone-app@1.0.0 build
> tsc --noEmit && vite build

vite v8.4.5 building client environment for production...
transforming...
✓ 29 modules transformed.
rendering chunks...
computing gzip size...
dist/assets/space-grotesk-vietnamese-wght-normal-D0rl6rjA.woff2   6.71 kB
dist/index.html                                                  12.35 kB │ gzip:  3.50 kB
dist/assets/space-grotesk-latin-ext-wght-normal-D9tNdqV9.woff2   18.94 kB
dist/assets/space-grotesk-latin-wght-normal-BhU9QXUp.woff2       22.28 kB
dist/assets/jetbrains-mono-latin-wght-normal-B9CIFXIH.woff2      40.40 kB
dist/assets/index-BWp7Wda7.css                                   16.39 kB │ gzip:  4.73 kB
dist/assets/index-B7e2Xues.js                                    54.60 kB │ gzip: 18.66 kB

✓ built in 155ms
```

`python -m pytest pipeline -q`

```text
...............................                                          [100%]
31 passed in 1.94s
```

`./scripts/check_no_data.sh` and `./scripts/check_repo_scope.sh`

```text
check_no_data: OK
check_repo_scope: OK
```

</details>