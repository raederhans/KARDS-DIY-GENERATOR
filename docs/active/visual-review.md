# Single-card visual review

Run after npm ci and Playwright Chromium installation. Set CHROMIUM_PATH to use an existing Chromium executable.

- `npm run visual -- --compare` checks eight card types in both languages against the numeric snapshot in tools/visual-baseline.json.
- `npm run visual -- --all --compare` renders the full bundled catalog, checks the same fixed subset and reports the wider averages.
- `npm run smoke:editor-quality` exercises the editor, save/reopen and 3× export in a fresh browser context.

Read .runtime/visual/report.json for per-card region scores. Do not commit generated previews or reference files. A change greater than one channel level on the fixed subset triggers review. Missing measurements on that subset fail the check. Review font availability and runtime versions before updating any snapshots.

## Measured change from 6b65ea7

Linux Chromium 158.0.8127.0 with Noto CJK installed. Each value is mean absolute RGB channel difference on a 0–255 scale, averaged over available cards in that region. Regions are fixed comparison windows, which can include adjacent background or illustration pixels. Artwork itself has no separate score. Lower values indicate closer pixels, with no claim of perceptual equivalence. These are calibration measurements, not a held-out benchmark.

| Region | Before | After |
| --- | ---: | ---: |
| Title | 27.75 | 23.04 |
| Rules and keywords | 30.88 | 21.29 |
| Paper strip | 25.07 | 12.85 |
| Left edge | 30.29 | 20.11 |
| Cost | 35.31 | 32.88 |
| Attack | 24.04 | 21.45 |
| Defense | 28.17 | 23.90 |
| Type icon | 18.18 | 18.07 |
| HQ defense | 21.71 | 21.46 |

Of 148 renders, four Chinese AVIF references produced black pixels in this runtime (blackout, dingo, fokker_d_xxi, task_force_44). Those rows are empty. The editor displays a labeled English fallback when the Chinese reference is blank. Five English HQ images originate from the project's own generator and serve only as regression fixtures. This leaves 139 external comparisons. The overall HQ defense score including synthetic fixtures moved from 17.10 to 17.30.
