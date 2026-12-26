# Architecture

A static web app: everything runs in the browser. Requirements are in [SPEC.md](SPEC.md).

## Folders

| Folder | Holds | May import |
|---|---|---|
| `src/cube/` | Moves, facelets and cube state | `cubing` |
| `src/device/` | Cubes: Bluetooth, simulated and replayed | `cube` |
| `src/capture/` | Recording, and reading and writing capture files | `cube`, `device` |
| `src/ui/` | React screens | `react`, `cubing`, `cube`, and the three contracts below |
| `src/app/` | Joins the others together | everything above |

- Only `src/device/bluetooth.ts` may import `smartcube-web-bluetooth`. It turns library events into ours, so no other code depends on the library.
- `src/main.tsx` only mounts the app. `src/checks.ts` is the deployment check's logic.
- `tests/architecture.test.ts` enforces these rules.

## Contracts

Read the comments in these files before building against them. Changing one affects every folder that uses it.

| File | Defines |
|---|---|
| `src/device/types.ts` | Device events and the `CubeDevice` interface, with the clock, ordering and privacy rules |
| `src/capture/types.ts` | The capture file format, version 1 |
| `src/app/types.ts` | `LabState`, `LabActions` and `LabController`: what the Lab screens render and call |

## Data flow

```text
CubeDevice --DeviceEvent--> controller in app/ --LabState--> screens in ui/
                                   |      <--LabActions--
                                   +--> recorder in capture/ --> capture file --> replay device
```

A replay delivers recorded events unchanged, so the same capture always gives the same result.

## Cube state

- `src/cube/facelets.ts` documents the facelet order and the centre-relative frame. `src/cube/state.ts` documents the composition convention: moves act on the right.
- `cubing` loads its 3x3x3 definition on demand. Await `loadCube()` once, then every other function is synchronous.
- Only the 18 outer-face moves are accepted. A device's facelets go through `parseFacelets`, which rejects unreachable states.
- Guesses about slices, wide moves or rotations must never feed back into this state.

## Dependencies

The Bluetooth library comes from GitHub, pinned to a commit, and is built during install. After any `npm install`, run `npm test`: npm may rewrite its address in `package-lock.json` to `ssh`, and a test says how to change it back.
