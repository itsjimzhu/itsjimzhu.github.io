# Project spec

The living record of what this app is for and how it should behave. Read it before
starting work, and update it in the same PR as any change to a requirement.

This repo is public. Never record cube MAC addresses, personal details, raw
captures or full personal algorithm sheets here. The one exception is the short
test recordings described under Data.

Status labels: **Confirmed** = stated or tested by the owner. **Handover** = from the
project handover, not yet discussed further. **Default** = chosen by the developer, open to change.

## Purpose

Train 3BLD with a real smart cube and get feedback from its moves, without
resetting, scrambling or marking attempts by hand. (Handover)

Main use case: continuous 3-style practice. Show a letter pair, detect from the
cube's state whether the right 3-cycle was done, then show the next pair without
solving the cube. (Handover)

## Requirements

### Platform
- Android Chrome is the primary target, probably the default way the app is used. Design and check the phone layout first. (Confirmed)
- Windows Chrome is also supported. (Confirmed)
- Target cube: GAN 12 UI. (Handover)
- Runs entirely in the browser, with no backend or accounts. (Handover)

### Interface
- Usable one-handed in portrait, with prompts readable at a glance. (Handover)
- Colourblind-friendly: prefer blue/orange, and never rely on red versus green alone. Pair colour with text or icons. (Handover)

### Training
- Judge attempts by the full cube state, not by matching move notation, so any correct algorithm counts. (Handover)
- Reject inverse cycles, wrong orientation and unintended changes to other pieces. (Handover)
- Inferred slices, wide moves and rotations must never change the tracked cube state. (Handover)
- Buffers: UF for edges and UFR for corners. (Confirmed)
- Lettering: A to X, four letters per face in the order U F R B L D, clockwise on each face from its top left. D is read after an x2. The sticker is named by its own face first. (Confirmed)
  - Edges: UB UR UF UL = ABCD, FU FR FD FL = EFGH, RU RB RD RF = IJKL, BU BL BD BR = MNOP, LU LF LD LB = QRST, DF DR DB DL = UVWX
  - Corners: UBL UBR UFR UFL = ABCD, FUL FUR FDR FDL = EFGH, RUF RUB RDB RDF = IJKL, BUR BUL BDL BDR = MNOP, LUB LUF LDF LDB = QRST, DFL DFR DBR DBL = UVWX
- Letter pair AB means the cycle buffer to A to B: the piece in the buffer goes to A, the piece at A goes to B, and the piece at B goes to the buffer. (Confirmed)
- A new algorithm or commutator can be added to training by doing it on the smart cube. The app notes the moves and saves them. (Confirmed)
  - The app works out the pair from the start and end states, and saves only after the user confirms. It saves nothing if moves may have been missed. (Default)
  - The face turns the cube reported are the saved record. Any slice, wide-move or bracket notation shown with them must have the same effect. (Default)
- Buffers and lettering are settings, with the values above as defaults. (Default)
- The hold, meaning the colours on top and in front, is a setting. The cube reports turns by colour, so pairs can only be judged in a known hold. The starting value is white on top and green in front until the owner says otherwise. (Default)
- An attempt is accepted at the first exact match. After a pause it may also be judged from the paused state, and is then marked as recovered. (Default)
- Algorithms and history are stored by sticker name, and letters are added for display and export. (Default)
- After a pause in an incorrect attempt, identify what was actually done, such as the inverse cycle. (Default)

### Data
- History stays on the device, with export and import. PC and phone histories are separate. (Handover)
- Exports should be easy to analyse in Python. (Handover)
- Algorithm sheets are imported as CSV grids, one for corners and one for edges. The column is the first letter of the pair, the row is the second, and same-piece cells are blank. (Confirmed) Two header rows and two header columns give the sticker names, then the letters. The buffer's own letters are left out.
- Sheet import checks every algorithm against its pair and lists the ones that do something else. It never changes them silently. (Default)
- The MAC address is entered in the app, stored only in that browser, and left out of exports. (Default)
- Short cube recordings may be committed as test data in `tests/fixtures/recorded/`, with the MAC address and device name removed. The owner approves each one before it is added. (Confirmed) The hardware name is removed too, because it can contain part of the MAC address. (Default)

### Side page: Mollerz memberships
- A page lists every WCA competitor with a Platinum, Opal or Diamond Mollerz membership, with their WCA ID. The app's home page links to it. (Confirmed)
- It replaces [the original list](https://sam596.github.io/WCA-Stats/mollerzmembership/Bronze), which is no longer updated, and keeps its rules. (Confirmed)
- The table is a saved snapshot made from the WCA results export. The page shows the export date and the WCA's attribution. (Default)
- Names, countries and WCA IDs on this page are public WCA results, so they are an exception to the rule above on personal details. (Default)

## Development decisions
- TypeScript and Vite, with React for the interface. (Default)
- `smartcube-web-bluetooth` pinned to a specific commit. (Default)
- One branch per milestone. Merge to `main` only when the owner says so or has explicitly preapproved that work. Merging deploys to <https://itsjimzhu.github.io/>. (Confirmed)

## Milestones
- [x] Deployment check: the live page finds the cube on Windows and Android.
- [ ] Smart Cube Lab: connection, live state, move and gyro log, capture, replay and simulated cube.
- [ ] Physical cube tests: turns, slices, wide moves, rotations, fast commutators and reconnecting.
- [ ] State and algorithm verifier.
- [ ] Continuous 3-style trainer.
- [ ] Algorithm library, history and offline use.

## Open questions
- Which colours the owner holds on top and in front.
- Whether a correct algorithm after a false start counts as correct or is recorded separately.
- Which pairs to train first.
- Whether syncing between devices is ever needed.

## Change log
- 2026-12-27: Spec created. Android confirmed as the primary target. Finding the cube confirmed on Windows and Android.
- 2026-12-27: Short, sanitised cube recordings allowed as test data, each one approved by the owner.
- 2026-12-27: Buffers, lettering, pair direction and algorithm sheet layout confirmed.
- 2026-12-27: Adding an algorithm by doing it on the cube requested.
- 2026-12-27: Mollerz membership side page requested.
