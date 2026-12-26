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
- After a pause in an incorrect attempt, identify what was actually done, such as the inverse cycle. (Default)

### Data
- History stays on the device, with export and import. PC and phone histories are separate. (Handover)
- Exports should be easy to analyse in Python. (Handover)
- The MAC address is entered in the app, stored only in that browser, and left out of exports. (Default)
- Short cube recordings may be committed as test data in `tests/fixtures/recorded/`, with the MAC address and device name removed. The owner approves each one before it is added. (Confirmed)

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
- Corner and edge buffers.
- Lettering scheme and cycle direction convention.
- Format of the existing algorithm sheet.
- Which pairs to train first.
- Whether syncing between devices is ever needed.

## Change log
- 2026-12-27: Spec created. Android confirmed as the primary target. Finding the cube confirmed on Windows and Android.
- 2026-12-27: Short, sanitised cube recordings allowed as test data, each one approved by the owner.
