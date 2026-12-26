# Architecture

A static web app: everything runs in the browser. Requirements are in [SPEC.md](SPEC.md).

## Folders

| Folder | Holds | May import |
|---|---|---|
| `src/cube/` | Moves, facelets and cube state | `cubing` |
| `src/device/` | The Bluetooth and simulated cubes, and the state tracker | `cube` |
| `src/capture/` | Recording, reading and writing capture files, and replaying them | `cube`, `device` |
| `src/ui/` | React screens, one folder per area, with their own styles | `react`, `react-dom`, `cubing`, `cube`, `src/checks.ts`, and the three contracts below |
| `src/app/` | The controller and `App.tsx`, which join the others together | everything above |
| `src/mollerz/` | The Mollerz memberships page: its data, code and styles | nothing |

- Only `src/device/bluetooth.ts` may import `smartcube-web-bluetooth`. It turns library events into ours, so no other code depends on the library.
- Replaying is in `src/capture/`, not `src/device/`, because it reads capture files.
- `src/main.tsx` only mounts the app. `src/checks.ts` is the deployment check's logic. Nothing else goes directly in `src/`.
- `mollerz.html` is a separate page and Vite entry. No other folder may import `src/mollerz/`, so the app never loads the member data.
- `src/style.css` and `index.html` are for the whole app. Styles for one area belong in its folder under `src/ui/`.
- `tests/architecture.test.ts` enforces these rules.

## Contracts

Read the comments in these files before building against them. Changing one affects every folder that uses it.

| File | Defines |
|---|---|
| `src/device/types.ts` | Device events, `CubeDevice` and `SimulatedCubeDevice`, with the clock, ordering, connecting and privacy rules |
| `src/capture/types.ts` | The capture file format, version 1, and `ReplayDevice` |
| `src/app/types.ts` | `LabState`, `LabActions` and `LabController`: what the Lab screens render and call |

## Data flow

```text
CubeDevice --DeviceEvent--> controller in app/ --LabState--> screens in ui/
                             |     |      <--LabActions--
                             |     +--> recorder in capture/ --> capture file --> replay device
                             +--> tracker in device/
```

- Devices report only what they observe. `src/device/tracker.ts` is the one place that works out the cube's state and whether it is in sync.
- To save the moves done between two points, use `movesBetween` in `src/device/tracker.ts`. Never collect move events yourself: they can be late, repeated or missing. Save only a "complete" list, which needs a fresh snapshot at both points.
- The controller runs the tracker, one per device object. It gives the recorder the start and end states, so the recorder does not track.
- While connected and not in sync, the controller asks the cube for a snapshot. After the page was hidden or asleep for long, it tells the tracker with `afterPause`, then asks.
- It also asks while in sync, because a lost turn shows only in the next event: 1 second after the last turn, and otherwise 5 seconds after the last snapshot, whoever asked for that. If there is no answer in 3 seconds it asks once more. If that fails too, `cube.request` is "unanswered", the screens stop saying "in sync", and it asks every 5 seconds after that. It does not do so in a replay or while the page is hidden.
- Every request for a snapshot goes through one place in `src/app/lab.ts`, so there is never more than one on its way. Do not send `requestFacelets` anywhere else.
- To be sure of the state now, call `confirmNow()` on the controller, for example at the start of an attempt, when its target is reached, or before saving an algorithm. It resolves with `{ tracking, confirmed }`, always from a request sent after the call, or with null if there was no such answer. A null can take 6 seconds, so set your own limit if someone is waiting. Give the `tracking` of two answers to `movesBetween`.
  - `confirmed` means that tracking is in sync on exactly the state the cube sent. It does not prove that every turn was reported: `movesBetween` tells that.
  - An answer does not name its request. One that is over 3 seconds late can be taken for the answer to the next request.
- Adding an algorithm counts requests, so nothing may ask behind its back. `pauseChecks(onOtherRequest)` stops every request the controller makes by itself, also when out of sync, after reconnecting and after a sleep. It returns `{ request, resume }`:
  - `request()` sends the caller's own requests through the same place. It never sends more than it was called, and never repeats one by itself.
  - `onOtherRequest` is called just before any other request goes out, such as Check cube or the start of a recording, and at once for earlier ones that may still be answered. For `src/learn/`, pass each on as "other-request".
  - Call `resume()` when the attempt ends, fails or its screen closes. Until then nothing else notices a lost turn.
- A recording is confirmed the same way at its start and end, for up to a second each. See `startChecked` and `endChecked` in `src/app/types.ts`.
- The cube's address is kept only by `src/app/macStore.ts`, in this browser. It reaches the device and the address prompt, and never `LabState`, an event or a file.
- `src/app/lab.ts` is the controller. `src/app/browser.ts` gives it the real browser: timers, downloads, the screen lock, and a warning before an unsaved recording is lost.
- The Lab is at `#lab`, always with the home page before it in the history, so that the back gesture can be stopped.
- A replay delivers recorded events unchanged, and tracking starts from the capture's `startState` and `device`. So the same capture always gives the same result.

## Cube state

- `src/cube/facelets.ts` documents the facelet order and the centre-relative frame. `src/cube/state.ts` documents the composition convention: moves act on the right.
- `cubing` loads its 3x3x3 definition on demand. Await `loadCube()` once, then every other function is synchronous.
- Only the 18 outer-face moves are accepted. A device's facelets go through `parseFacelets`, which rejects unreachable states.
- Guesses about slices, wide moves or rotations must never feed back into this state.

## Dependencies

The Bluetooth library comes from GitHub, pinned to a commit, and is built during install. After any `npm install`, run `npm test`: npm may rewrite its address in `package-lock.json` to `ssh`, and a test says how to change it back.
