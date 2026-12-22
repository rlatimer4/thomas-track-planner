# Track Planner implementation and validation

## From a collection to a running layout

1. In **My track**, search by model or name. Compare the kit's track diagrams or attach a reference photo you have permission to use. Photos stay in IndexedDB on this device. Create an empty collection for another household. Switching collections changes available stock throughout the app. Adjust loose counts below zero for lost or broken parts.
2. In **Settings**, enter the available floor space, train size, simultaneous engines and calibration. For custom scenery, copy a track piece in **Catalog** and enable an accessory footprint. The solid rectangle is defined in units of one straight with lower and upper levels. Include the measurement source when sharing a definition.
3. Try **Auto design**. Add a hypothetical kit to the search to see what it unlocks. The collection remains unchanged. Open a result and return to **My track** for missing track and up to five kits ranked by how many missing pieces they cover. Check supports separately in **Build**.
4. Select a piece or group in **Build** and choose **Lock for Auto design** to keep it on the next search. The search aligns candidates with the locked section by rotation and translation. Every locked code, position, rotation and elevation must match. A timeout without a match does not establish that the section is impossible to extend.
5. **Build Along** numbers each connected section, shows the current piece and end labels, lists supports and saves progress per plan. Changes that alter the assembly steps restart the checklist. Print the full sequence with **Print plan**. Check missing supports before running a real train.
6. **3D** offers orbit, pan, zoom, ground view, transparent clearance envelopes and assembly playback. Select a starting end and switch routes before pressing **Run trains**. Up to four trains can follow a single route. Opposing directions require a loop. Different speeds exercise rear-end conflicts. Warnings combine route tracing, sampled vehicle positions and static clearance checks. Changing controls restarts playback. The preview is a geometric approximation. Motor torque, traction, track flex and rolling resistance are unmodeled.
7. **Gallery** opens saved layouts and starter copies. Download a plan or share it through the device share sheet where available. Open received files with **Build → Import**. **Catalog** imports and exports community definitions and kits. There is no central upload service. Version 3 local saves migrate versions 1 and 2. **Settings → Restore previous save** recovers one prior state. Photos are separate and never exported.

## Generation controls

| Preset | Effect |
| --- | --- |
| Toddler Friendly | Prefer fewer parts, supports and switches, with simple loop settings |
| Maximum Track | Favor using more inventory |
| Mountain Adventure | Reward height, crossings and a tunnel |
| Busy Railway | Prefer many loops and filter out insufficient passing capacity |
| Small Space | Penalize occupied area and turn off optional hills |
| Grand Tour | Reward the length of a returning circuit |

The preset initializes controls that can be adjusted. Choose required pieces from the available inventory or enter comma-separated codes. Only supports actually allocated to joints count. Missing stock is flagged before starting a search. Required codes, minimum circuit distance, capacity, reach and available space are filters. Favorites, bridge count, tunnels and easy assembly affect scoring. Reach assumes access along both long sides. Circuit testing follows the first entry through two switch configurations, all primary and all alternate. It does not enumerate every mixed switch setting. One-route destinations matching the ports of S1 or C can occupy those slots. The generator prioritizes one copy of each requested compatible piece. Special multi-route pieces such as LS still need their own placement rules. The simulator lets you choose each exit of a three-way fork individually.

## Evidence

The Linux web validation run passed TypeScript, the production build, 86 Vitest tests and 18 Playwright cases (nine journeys on each of two Chromium viewports). The browser run used `CHROMIUM_PATH=/usr/bin/chromium npm run test:e2e`. The lazy-loaded Three.js preview chunk exceeded Vite's 500 kB advisory threshold at approximately 555 kB before compression. It is included in the offline cache.

- **Accuracy and usability** — Tests cover connected assembly order, raised supports, 100 seeded circle transformations, accumulated joint play, rotated bucket footprint, kit coverage and save migration. The play warning sums absolute gaps and angular offsets per connected component. Actual errors can cancel. See [physical validation](PHYSICAL_VALIDATION.md).
- **Generation** — Tests cover fixed poses, reach, required codes, favorite curves, custom destinations and minimum circuit length. Scoring reuses connectivity and the search caches checks for repeated bare loops. Collision checks use numeric spatial buckets and discard distant points before computing joint details.
- **Visualization** — Unit tests cover loop distance, open ends, conflicting directions and catching a slower train. Playwright renders a six-curve loop, plays assembly and verifies a head-on collision on desktop and phone viewports.
- **Distribution** — The production build generates a scoped offline cache, including the generation worker and lazy 3D bundle. Serve the complete dist directory over HTTPS and use the browser's install action. The first load needs connectivity. The development server does not install the worker. Browser checks include offline generation, layout downloads, print output, collections, photo persistence and migration recovery. Phone coverage uses Chromium emulation.
- **Outstanding** — Real hardware measurements and an actual assembly comparison are pending. The Linux desktop CI job is configured but unverified locally because Rust and WebKitGTK development files are unavailable. GitHub Pages deployment is manual and requires Pages configured for Actions. Desktop installers use the existing Desktop builds workflow. No public deployment or release was performed.

## Fixed-work benchmark

Run `npm run benchmark` with GLK80 + HNP81, seed 42, branching search and 6,000 attempts per preset. The 30-second time limit is a fallback. Compare runs that finish before the time limit. The table reports medians of three Linux runs per version on the same machine. The baseline used the same attempt limit before the indexing and generator changes. Elapsed times include generation and exclude the subsequent independent validation pass.

| Preset | Before | After | Valid results | Best score | Top pieces | Top area (mm²) | Top warnings |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Small Space | 3,801 ms | 2,548 ms | 8 | 39 | 6 | 198,916 | 1 |
| Grand Tour | 490 ms | 354 ms | 2 | 338 | 32 | 2,295,792 | 3 |
| Mountain Adventure | 1,501 ms | 987 ms | 8 | 263 | 16 | 674,368 | 1 |

The output counts and top-candidate metrics matched across all six runs. Each returned layout passed the validator without errors. A passing software check does not establish physical fit.
