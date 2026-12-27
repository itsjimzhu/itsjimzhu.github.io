# Architecture

A static web app: everything runs in the browser. Requirements are in [SPEC.md](SPEC.md).

## Folders

| Folder | Holds | May import |
|---|---|---|
| `src/cube/` | Moves, facelets and cube state | `cubing` |
| `src/algs/` | What algorithms do, 3-style pairs, lettering and sheet checking | `cubing`, `cube` |
| `src/device/` | The Bluetooth and simulated cubes, and the state tracker | `cube` |
| `src/capture/` | Recording, reading and writing capture files, and replaying them | `cube`, `device` |
| `src/training/` | The trainer's logic: choosing cases, judging attempts, timing them, and when each pair comes back | `cube`, `algs`, `types.ts` and `tracker.ts` in `device`, `types.ts`, `cases.ts`, `order.ts` and `trainer.ts` in `storage`, and `ts-fsrs/models/fsrs-6` |
| `src/storage/` | Saved settings, algorithms, sessions, attempts and solves, the built-in algorithms, sheet import, and export files | `algs`, `cube` |
| `src/learn/` | The logic for adding an algorithm by doing it on the cube | `cube`, `algs`, `types.ts` and `tracker.ts` in `device`, and `timing.ts` in `training` |
| `src/solves/` | The logic of timed solves: scrambles, following one, timing, and the pairs that were done | `cubing`, `cube`, `algs`, `types.ts` and `tracker.ts` in `device`, `types.ts` in `storage`, and `timing.ts` in `training` |
| `src/ui/` | React screens, one folder per area, with their own styles | `react`, `react-dom`, `cubing`, `cube`, `src/checks.ts`, the contracts below, `hold.ts`, `lettering.ts`, `stickers.ts` and `view.ts` in `algs`, and `storage/types.ts` for the algorithm screens |
| `src/app/` | The controller and `App.tsx`, which join the others together | everything above |
| `src/mollerz/` | The Mollerz memberships page: its data, code and styles | nothing |

- Only `src/device/bluetooth.ts` may import `smartcube-web-bluetooth`. It turns library events into ours, so no other code depends on the library.
- Only `src/training/` may import `ts-fsrs`, and only its FSRS-6 model. The package's own scheduler is asynchronous, seven times as large, and has learning steps that a round does not need.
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
| `src/app/holdTypes.ts` | `HoldState` and `HoldController`: how the cube is held, for a page that shows it |
| `src/app/libraryTypes.ts` | `LibraryState`, `LibraryActions` and `LibraryController`: the same for the algorithm screens |
| `src/app/practiceTypes.ts` | `PracticeState`, `PracticeActions` and `PracticeController`: the same for the practice screens |
| `src/app/addingTypes.ts` | `AddingState`, `AddingActions` and `AddingController`: the same for adding an algorithm |
| `src/app/solvingTypes.ts` | `SolvingState`, `SolvingActions` and `SolvingController`: the same for timed solves |
| `src/app/statisticsTypes.ts` | `StatisticsView`: what the statistics screens show |

## The app and its pages

`App.tsx` owns what the pages share, in `src/app/shared.ts`: one controller with its cube, and one open database. Each is made when a page first needs it, and closed with the app. `src/app/page.ts` is the contract for a page.

- The home page is `TimerPage.tsx`, with the tabs Solve and Alg training, and the menu. The last tab is remembered in this browser: `remembered.ts`. Its parts are in `src/ui/timer/`.
- `#practice`, `#solve`, `#menu` and `#cube` are the home page too: alg training with something open, a running solve, the menu, and the connection. Opening one is not leaving the page, so a round goes on. They are addresses only so that back closes them, and not the app. `isTimer` in `pages.ts` knows them.
- Space and a tap on the middle are `usePress` in `src/ui/timer/press.tsx`. It takes what they do now, or null. Put `data-press` on the middle. A drag there, such as turning the cube, does nothing.
- `src/look.css` has the colours and sizes of every page. Use its variables, not new colours.
- `src/app/pages.ts` decides which page is shown: home, `#lab`, `#algorithms`, `#statistics`, `#add`, or one of the four above. Home is always the history entry before a page, also for a bookmark or an address typed while the app is open, so that the back gesture leads there and can be stopped. Do not call `history` anywhere else.
- To go from one page to another, use `goTo`. It replaces the page's history entry, so back still leads home. It can put a detail in the address, such as `#add/UFR-UBL-FDR` or `#practice/UFR-UBL-FDR`.
- To ask before a page is left, or to close what is open first, give `beforeLeave` a check. It gets the page that he goes to. The app closes the address prompt by itself.
- `NeedsCube` and `NeedsDatabase` give a page its parts, or say why it cannot have them. If the browser closes the database, `NeedsDatabase` replaces the page with a request to reload. The Lab does not use it, because it must work without saved data.
- When a page is left, `leavePage()` on the controller keeps a connected Bluetooth cube and drops the rest: a recording, a replay, the simulated cube, an attempt to connect, and a forgotten pause of the checks. So a replay or simulated cube never reaches another page, and a recording is never open outside the Lab.
- The regular checks go on while a cube is connected, whatever the page. The screen is kept awake only on pages that use the cube.
- A page that uses the cube, other than the Lab, shows the connection with `src/ui/lab/CubeConnection.tsx`. The home page opens it from the button at the top.
- `mollerz.html` is a separate page, so opening it closes the app and disconnects the cube.

## Showing the cube

A cube's state and turns are by colour, whatever way it is held. Only the screen changes that.

- `CubePicture` in `src/ui/cube/` draws the cube flat, and `Cube3D` in 3D. Use them on every page that shows one, and give them the state as it is and the hold. Both give a screen reader the same words, about all six sides.
- `Cube3D` is plain CSS 3D. React renders only the colours, and those are always the state as it is. A turn is drawn by putting its side back and letting it come, so the picture ends up right whatever happens to the drawing. It finds the turn by comparing two states. If one or two turns do not explain the change, it just shows the new state. Give it `lastTurn` where that is known: two turns of one side can come at once, and the states alone do not tell which way it went.
- `motion.ts` there works out how the whole cube is turned: in the hold, dragged, or following the gyro. It draws 125 ms late, to have the next sample to move towards, and the turns wait as long. `geometry.ts` has the places of the stickers.
- What the gyro says is a guess, and goes only into `CubeMotion`. Nothing may read it back from there for the state, the hold, a judgement or a recording. The first sample after connecting counts as the hold, and after that only Reset, or another hold, changes what does. A page that can show the flat picture instead gives the hold to `CubeMotion` itself, so that a choice made there counts at once.
- Gyro samples come many times a second, so nothing may render for them. `feedGyro` in `src/ui/lab/gyro.ts` hands them on, and `useLiveText` writes the numbers. Nothing is drawn while the cube is still, or not on the screen.
- `src/algs/view.ts` works out the stickers and the names of turns for a hold. Use it last, for showing. What it gives must never reach the tracker, a recording or saved data.
- In the code and in JSON files the solving orientation is called `hold`. Every text for the user, and the CSV export, says "solving orientation" or "orientation".
- The hold is the setting `hold`, for the whole app. A page that needs the database reads it there. The Lab takes `Shared.hold` (`src/app/hold.ts`), which also works without a database: then it gives the default and a `problem` to show. It gives no hold until the saved one is read, so that nothing is drawn in a wrong one.
- `LiveCube` is the cube of the home page. It never follows the gyro. How far it was dragged is in `localStorage` too, with the hold it was dragged in, and is only for its `CubeMotion`. With another hold it does not count.
- `ChoosingMotion` in `motion.ts` is for choosing a hold: there a drag turns the cube itself, and it settles in the nearest hold. `src/ui/timer/Orientation.tsx` uses it on the home page.
- Which picture was chosen, and whether it follows the gyro, is in `localStorage` (`look.ts`), because it is about this browser.
- The sticker colours are in `src/ui/cube/cube.css` as `--sticker-U` and so on, one set for the whole app. They are matched to a GAN stickerless cube. `tests/cube-picture.test.tsx` has the least difference that they must keep, also for red-green colour blindness.

## Data flow

```text
CubeDevice --DeviceEvent--> controller in app/ --LabState--> screens in ui/
                             |     |      <--LabActions--
                             |     +--> recorder in capture/ --> capture file --> replay device
                             +--> tracker in device/
```

- Devices report only what they observe. `src/device/tracker.ts` is the one place that works out the cube's state and whether it is in sync.
- To save the moves done between two points, use `movesBetween` in `src/device/tracker.ts`. Never collect move events yourself: they can be late, repeated or missing. Save only a "complete" list, which needs a fresh snapshot at both points.
- GAN cubes have a fault: the state they send while the turn counter is at 255 says 0. The turns are numbered correctly. The devices pass it on unchanged, and the tracker puts it right:
  - It compares the stickers. If they are our state after turn 255, the state counts as 255 and confirms it. The two can never look the same, because every quarter turn changes the parity.
  - If it cannot tell yet, as with the first state after connecting, it follows both readings until later turns or states prove one, and reports a break only if both have one. `movesBetween` works from such a point too.
  - If that first state says 0 and turn 0 follows, the turn counts as new. If the state included it after all, the cube looks one turn off until the next states show it, without a break.
  - The simulated cube imitates the fault with `faultyAt255`.
- The controller runs the tracker, one per device object. It gives the recorder the start and end states, so the recorder does not track.
- While connected and not in sync, the controller asks the cube for a snapshot. After the page was hidden or asleep for long, it tells the tracker with `afterPause`, then asks.
- It also asks while in sync, because a lost turn shows only in the next event: 1 second after the last turn, and otherwise 5 seconds after the last snapshot, whoever asked for that. If there is no answer in 3 seconds it asks once more. If that fails too, `cube.request` is "unanswered", the screens stop saying "in sync", and it asks every 5 seconds after that. It does not do so in a replay or while the page is hidden.
- Every request for a snapshot goes through one place in `src/app/lab.ts`, so there is never more than one on its way. Do not send `requestFacelets` anywhere else.
- To be sure of the state now, call `confirmNow()` on the controller, for example at the start of an attempt, when its target is reached, or before saving an algorithm. It sends a request after the call, or once one that is on its way is dealt with, and resolves with `{ tracking, confirmed }` from the next state the cube sends, or with null if none came. A null can take about 9 seconds, because an earlier request may have to run out first, so set your own limit if someone is waiting. Give the `tracking` of two answers to `movesBetween`.
  - `confirmed` means that tracking is in sync on exactly the state the cube sent. It does not prove that every turn was reported: `movesBetween` tells that.
  - An answer does not name its request. So one that is over 3 seconds late, or a state that the cube sent by itself just before, can be taken for the answer. Then `confirmed` is about that older state.
- To follow the cube, use `followCube(listener)` on the controller. It gives the tracking now, then each event with its tracking, "slept" after a sleep, and "replaced" when the device object is gone. It leaves out gyro samples and replays. Never subscribe to a device or run a second tracker. The trainer needs "event" only. `src/learn/taking.ts` needs all three: on "replaced", cancel and make a new one. Call `stop()` when the page goes.
- Adding an algorithm counts requests, so nothing may ask behind its back. `pauseChecks(onOtherRequest)` stops every request the controller makes by itself, also when out of sync, after reconnecting and after a sleep. It returns `{ request, resume }`:
  - `request()` sends the caller's own requests through the same place. It never sends more than it was called, and never repeats one by itself.
  - `onOtherRequest` is called just before any other request goes out, such as Check cube or the start of a recording, and at once for earlier ones that may still be answered. For `src/learn/`, report each as "request-sent".
  - Call `resume()` when the attempt ends, fails or its screen closes. Until then nothing else notices a lost turn.
- A recording is confirmed the same way at its start and end, for up to a second each. See `startChecked` and `endChecked` in `src/app/types.ts`.
- The cube's address is kept only by `src/app/macStore.ts`, in this browser. It reaches the device and the address prompt, and never `LabState`, an event or a file.
- `src/app/lab.ts` is the controller. `src/app/browser.ts` gives it the real browser: timers, downloads (`src/app/saveFile.ts`, which the algorithm screens use too), the screen lock, and a warning before an unsaved recording is lost.
- A replay delivers recorded events unchanged, and tracking starts from the capture's `startState` and `device`. So the same capture always gives the same result.

## Cube state

- `src/cube/facelets.ts` documents the facelet order and the centre-relative frame. `src/cube/state.ts` documents the composition convention: moves act on the right.
- `cubing` loads its 3x3x3 definition on demand. Await `loadCube()` once, then every other function is synchronous.
- Only the 18 outer-face moves are accepted. A device's facelets go through `parseFacelets`, which rejects unreachable states.
- Guesses about slices, wide moves or rotations must never feed back into this state.

## Algorithms and pairs

`src/algs/` is pure functions: no screens, storage or timing. `parseAlg` reads notation and enforces the limits before expanding anything, so never pass a user's text to `cubing` directly. `parseAlg` never throws. Effects come in two types, and TypeScript keeps them apart: `HeldEffect` is by position, as the person sees it, and `CubeEffect` is by colour, as the cube reports it. A cube state is by colour, so applying a `HeldEffect` to one does not compile: do not cast it. Converting between them needs the hold, and there is no default hold in this folder: pass the user's setting. Use `pairTarget` for the change to wait for and `pairBetween` to name what was done. Both use sticker names; letters are only for display and input, through `lettering.ts`. `checkSheet` reports on a CSV sheet and never changes it. Its `endsTurned` marks an algorithm that leaves the whole cube turned: warn about those, because the next pair is misjudged unless the person turns back.

## Training

`src/training/` is pure: no screens, storage, timers or clocks. `session.ts` is a state machine. Give it every device event with its tracking, the user's actions, and a tick when `nextCallAt` says so. The same options and inputs always give the same outputs, so a session can be replayed. The rules for judging are at the top of that file.

- An attempt is "ended" at once, for the screen, and "settled" once the cube's own state agrees. Save only settled attempts: a "correct" can be settled as invalid.
- When the session gives "request-facelets", call the Lab controller's `confirmNow()`, and ignore its result: the answer reaches the session as an ordinary event. Never send "requestFacelets" for the trainer, because only one place may ask the cube. Leave the regular checks running. Without answers no attempt is ever confirmed. The view's `notConfirming` says when that has gone on for too long.
- The view's `last` leaves out an invalid attempt without a turn, so "retry-last" goes to what the user really did last.
- An action about a prompt carries the number of the prompt that was on the screen, and does nothing if another is shown by then. "pause" and "stop" always count. An action taken while turns are late waits for them: the view's `queued` says so. Only "resume" cancels a waiting "pause", and nothing cancels a waiting "stop".
- Turns that undo the last mistakes count for nothing. The prompt keeps its number, but its `shownAtMs` starts again. Show "Undone" for a moment when the view's `undone` says so. The turns are saved in the attempt's `leadIn`, like every other turn between two attempts.
- `AttemptRecord` has every field of a saved attempt, apart from the ids. Save `trainerOf(settings)` and the number of cases with the session. Storage accepts whatever `settingsProblem` does, because both use `storage/trainer.ts`.
- Cases are sticker names, as `caseOf` in `storage/cases.ts` writes them. All defaults, including the pause lengths, are in `settings.ts`.
- A session has one hold, one set of settings and one list of cases. Make a new one to change any of them.
- With `once`, the session ends by itself: "right" when each case was done from memory, "asked" when each was asked. The view's `left` counts down. After the last one it says `waitingFor: "confirming"` until the cube has confirmed it, because it can still come back. Then the phase is "stopped". Without `once` nothing changes.

## The schedule

When each pair comes back is worked out from the saved sessions and attempts, and never saved. So a merge or a restored backup needs nothing more, two devices with the same attempts and algorithms agree, and a changed rule applies to everything at once. The practice page uses it for its rounds, and a pair's page for the date of the next review.

```text
listSessions, listAttempts,
listAlgorithms, the time   --> scheduleOf --> todayOf, sortingOf or weakestOf --> createSession({ once })
             ^                                                                             |
             +-------------------------------- settled attempts ---------------------------+
```

- `schedule.ts` has the rules at its top, and their numbers in `RULES`. A card is one case, so a pair and its inverse are two. `results.ts` says what one attempt means.
- `today.ts` makes the lists, with its numbers in `LIST_RULES`. It takes pairs in the order in which new ones are to be learned, and gives back the same objects. Work out the schedule again after every round.
- Give `todayOf` the end of the user's day, such as the next 4 in the morning. Nothing else here knows about time zones: a review is a try after 8 hours without the pair.
- Pass the main algorithm's id with each pair, or null if none is chosen, as the drill does for an attempt. The pair is new again only if the algorithm of its last attempt still exists and has other turns. The text of an algorithm can change without that, because its id stays.
- Give `scheduleOf` every saved algorithm, not only the main ones. One that is missing counts as deleted, and says nothing: a list that is deleted and imported again has new ids, and must not make every pair new. If a pair had started again before its old algorithm was deleted, the turns he did still show that, once he has done the new one as it is written. That also holds after the new list was imported again, as long as nothing with the old turns exists.
- What this cannot see: a pair whose algorithm was replaced and deleted before the new one was done right keeps its history. Two devices with different main algorithms for a pair start it again each time he changes device, once their histories are merged. Deletions are not merged, so such devices can disagree about a pair.
- Attempts more than a day after now were made with a wrong clock. They count as older than all others, so no pair is hidden or forgotten. But once their date has come, nothing shows that it was wrong, and each counts as a try on that day.
- Wrong attempts that are right in one other solving orientation count for nothing, from three in a row. The one that he stops or pauses to take the app's offer is one of them.
- A "don't know" that he takes back with "retry-last" counts for nothing. Only the numbers of the prompts and `hinted` show that: see `takenBack`. The last pair of a round cannot be taken back, because the round is over.
- A sorting round is `sortingOf` with `once: "asked"`, and `besideInverse` off. In it, "skip" is saved as "skipped" with `hinted`, which says that he did not know the pair. A skip elsewhere is not `hinted`, and says nothing. So no field had to be added.
- A pair is still to be sorted if it has no card. An attempt that says nothing, such as one with a lost connection, makes no card.
- A pair that is right at its first try ever was known before. FSRS would bring all of those back after 2 days, or 8 if they were easy. Instead at most 25 get the same day, and the next ones the day after. Those with the longest recall come first, so the dates of the others can still move while he goes on sorting. The days are counted in UTC, so that devices agree. So one local day can get a few more.
- New pairs: half of the places are for those tried last, and half for those never tried or tried longest ago. They count with his own time after ten of them.
- `tests/review-person.ts` is a made-up person who practises with all of this. `VITE_REVIEW_DAYS=365 npx vitest run tests/training-year.test.ts --disable-console-intercept` shows a year. Run it after changing a number in `RULES` or `LIST_RULES`.

What the screens take care of. Keep it so:

1. After a change of orientation or a replaced cube, the round goes on with only the pairs that are left: `left` in `drill.ts`.
2. The drill ends its saved session when the round stops by itself: `isOver`.
3. The limit for new pairs is for the day, so `newToday` is given, with both kinds.
4. Always show Stop. It is the only way out if the cube never confirms the last pair, or if he skips the last pair, which then returns at once.
5. A time limit with nobody there pauses the round, even when nothing is left. It ends only after Resume.
6. The schedule is worked out again in `#refresh` of `controller.ts`: when the page opens or is shown again, and after every round, once all of its attempts are saved. It is null meanwhile. A day starts at 4 in the morning by the local calendar: `src/app/day.ts`.
7. An algorithm's id is passed only if it is the main one.
8. While sorting, Skip is "Don't know" and has its own words.

## Practice

`PracticePage` in `src/app/practice/` needs the cube and the database. The screens in `src/ui/practice/` only render its state.

- `controller.ts` reads what is saved, remembers the last choice and runs one drill at a time. `pick.ts` decides which pairs, and which times count. `drill.ts` drives the trainer with the cube. `saver.ts` saves.
- Pause lengths and waiting times are in `src/training/settings.ts` and `src/app/practice/times.ts`, and nowhere else.
- The drill holds the trainer by itself while the page is hidden or the cube gives no answer. It goes on after `confirmNow()` has answered, so that no pair is shown before the cube's state is known. If the user paused, only the user resumes.
- After a lost connection the trainer waits for the cube by itself. The user only connects again.
- The owner's cube also sends its state about once a second without being asked. One from before the last turn has a lower serial, so it confirms nothing.
- A replaced cube starts a new saved session, because prompts are numbered from 1 again. The result at the end is about both.
- Closing the page stops the trainer, but the drill follows the cube until its last attempts are settled, a few seconds at most, and then lets go of everything.
- A session is saved with its first attempt, so one without attempts leaves nothing. Attempts that cannot be saved wait in memory, and every later one tries again.
- The last choice is in `localStorage`, because it is about this browser. The hold is an ordinary setting.
- A pair in the address, such as `#practice/UFR-UBL-FDR`, is offered once in place of that choice, and does not change it.
- Turns put back before a pair go to the attempt's `leadIn`, so `moves` and both times begin with the pair. A `leadIn` that is not empty marks such an attempt, and keeps its recall out of the middle.
- `src/training/holds.ts` looks for another hold in which the latest wrong attempts are right. The drill only shows it. Taking it saves the setting and starts a new round, because a session has one hold.
- The parts of the drill screen have fixed heights, so that the letters never move. Keep it so: a message that needs more room belongs on another screen.
- A speed drill is the round "speed": `#practice/UFR-UBL-FDR/speed`, one pair, with `shown` in the session, so every attempt is saved as `hinted`. Its saved session has `caseCount` 1 and `avoidRecent` 0, which no other round has. `isSpeedDrill` in `src/training/results.ts` knows it by that, and the schedule and `pastOf` leave it out. Statistics should too, where they are about memory. `speed.ts` works out the times and the pauses. Comparing is the same round with two algorithm ids in the address, `#practice/UFR-UBL-FDR/compare/ID/ID`, and is saved in the same way. `algorithmId` stays that of the main one, so which of the two was done is known only from the attempt's `moves`.
- `speech.ts` says each new pair, and "DNF" for a mistake. It only listens to the controller's state.
- The simulated cube never reaches this page: see `leavePage`. If development uses one here, its session is saved as "simulated".

## Saved data

`src/storage/` keeps everything in one IndexedDB database. `types.ts` describes the records.

- Every record goes through `check.ts` before it is saved, exported or imported. It refuses unknown fields, and no field takes free text, so a MAC address or device name has nowhere to go. Keep it that way: the MAC address must be stored somewhere else.
- Input the user can correct gives `{ ok: false, message }`. Storage that does not work throws a `StorageError`, whose message can be shown.
- A setting is saved only when the user chooses it. Pass `saveSettings` only what they changed. An export names the chosen ones in `settingsChosen`, and an import ignores the rest, so one device's defaults never replace another's choice.
- `saveSettings` and `editAlgorithm` also take what the page was showing, and refuse if that has changed since, so an old tab cannot undo a newer change.
- A saved algorithm with `endsTurned`, and the cells in a sheet preview's `endsTurned`, leave the whole cube turned: warn about them.
- Lists of attempts, the schedule and the CSV use `oldestFirst` in `order.ts`: by time, then by session and `number`, because two prompts can have the same time.
- An attempt's `algorithmId` can point to an algorithm that has been deleted. A merge that keeps this device's copy of an algorithm points the imported attempts to it.
- `check.ts` limits an attempt or algorithm to `MAX_TURNS` turns and a time to a year, and `transfer.ts` limits a file to `MAX_FILE_LENGTH`. The trainer must end an attempt before it passes the first limit, or it cannot be saved.
- Turns are saved by colour, as the cube reports them. Algorithms from the cube carry their hold, and attempts use the hold in their session's settings.
- A unique index allows one main algorithm per case, so a mistake or a second tab cannot save another.
- To change the schema, add a step to `STEPS` in `database.ts`, and never edit a released one. If the records change, also raise the version in `transfer.ts`, which is separate, and keep reading older files. Version 2 of both added the solves.
- Open the database once with `openDatabase({ onClosed })`. When another tab upgrades it, this one is closed and must ask for a reload. A tab that the browser has frozen cannot answer, and the other then waits without any event: `Shared` says what to do after `STORAGE_SLOW_MS`, and lets go of the database before its own tab is frozen, unless a round or a solve runs or something objects to `beforeunload`.
- To import a sheet: `checkSheet`, `previewSheet`, let the user look, then `saveSheet`. To import a file: `readTrainingFile`, `previewImport` to say what will happen, then `importTraining`.
- Both exports return `problems`: show them. A JSON file leaves out damaged records, and attempts whose session is damaged. The CSV still has those attempts, and its `damage` column says what is wrong.
- The checks say where in a file a problem is. `src/app/library/problems.ts` puts that in the user's words: use it before showing one.
- Browser storage is not a backup. Call `askToKeepData`, and still remind the user to export.

## Built-in algorithms

`src/storage/built-in/` has the two sheets, in the layout that the app imports. To change an algorithm, edit its cell: `tests/built-in.test.ts` runs every one through the app's own check. `src/storage/builtIn.ts` does everything with them.

- Load them only with `loadBuiltIn()`, which is a dynamic import, so that they stay out of the first load.
- A page that shows or adds algorithms calls `firstUse(db)`. It decides and saves in one transaction, so two tabs cannot both do it, and a full disk leaves nothing. While the database is open it gives the same answer again, so that each page can say what happened.
- The row `builtIn` in the settings store says that this is done. It is no setting, and `settingsFrom` and the backup file leave it out. Never put the set in without looking at it. Loading a backup writes it too.
- Their `source` is "built-in". Editing changes it to "typed", and saving a sheet that has the same one changes it to "sheet". Removing the set goes by that, so it never takes away what is in the user's sheet.
- To save a sheet, give `saveSheet` all of `sheetItems(preview)`, not only the additions.
- `createdAt` gives the order of a pair's algorithms, which decides the main one when the set is removed. Set it with `timeAfter`, which keeps the times of a pair apart, and sort with `byAge`. Never leave the order to the random ids.
- They are saved without the check, to save time at the first start. That is safe only because the tests check them all, and their exact text.
- In tests, call `declineBuiltIn(db)` first, or give the controllers `builtIn: false`, to start from an empty list.

## Algorithm screens

`LibraryPage` in `src/app/library/` takes an open database and the ways out, and needs no cube. `controller.ts` there does all reading, checking and saving. The screens in `src/ui/library/` only render its state, and use the Lab's styles and double-tap guard.

- After every change, and whenever the page is looked at again, everything is read from the database again, so another tab's changes show up. A change is refused if what it is about is no longer as it was on the screen.
- `LibraryPage` notices by itself when its database is closed, and then only offers a reload.
- `src/ui/library/leaving.tsx` decides what back and Home do. Whatever opens over the list or tabs calls `useBack`, and a form calls `useForm`, which asks before typed text is lost and makes the browser ask before a reload. The one opened last is closed first. Home does not close things one by one: it leaves, after that question if it is needed. If the browser closes the database, the text is lost, because nothing can be saved any more.
- When the last backup was made is in `localStorage`, not in the database, because it is about this browser. A backup counts only once the user says that the file arrived, and as complete only if nothing was left out of it.
- Rows of the list that are off the screen are not drawn (`content-visibility`). Keep `PairRow` objects the same when nothing changed, or every row is rendered again.
- `npm run build:library-preview` builds the page by itself, with made-up algorithms to fill it. They are made by a search in `preview/madeUp.ts`.

## Adding an algorithm by doing it

`src/learn/` decides, and has no screens, storage, timers or Bluetooth.

1. `taking.ts` takes down the turns. It is a state machine: give it every device event with its tracking, the user's actions, and a tick when `nextCallAt` says so. The rules that keep out a missing or extra turn are at the top of that file.
   - Create it once per device, and keep it across attempts and reconnections.
   - It counts requests for the cube's state, to know which answer is new enough. When it asks, pass that on. Report "request-sent" when any request is really sent, its own too, because the sender may hold one back or make one of several.
   - Between attempts requests need not be reported. Then give "start" and "again" the number that may still be answered, as `openRequests`.
   - Keep the result of `step` before acting on its outputs: "request-sent" can come before the call that asks returns.
   - After `afterPause`, tell it "slept". The attempt then ends at once.
   - Tell the user to go only in the phase "doing". If he presses done before any turn, it stays there, with `tooSoon`.
   - A take is thrown away only by "cancel", or with `discard`, so ask first.
2. `reviewTake` in `review.ts` says what was done. Only a pair has an `offer`, and only an offer can be saved.
3. `suggestNotation` in `suggest.ts` looks for notation. It pauses for the page, and `signal` stops it.
4. `checkNotation` checks what the user types instead, and `toSave` gives what `addAlgorithm` in `src/storage/` takes.

- The turns are saved as the cube reported them, even if some cancel out. `cancelling` counts those.
- "The same turns" ignores the order of a slice's two halves, the direction of a half turn, and turns that cancel out.
- The hold is given with "start" or "again", and the take keeps it. Neither the cube nor this code can tell if that is wrong.

`AddPage` in `src/app/adding/` joins that to the cube and the database, and the screens in `src/ui/adding/` only render its state.

- Everything that reaches `taking.ts` goes through `#input` in `controller.ts`. That is also where the regular checks go on again when an attempt ends, whatever ended it. Keep it the only way in.
- It calls `pauseChecks` twice: one pause sends its requests, and the other hears when any request is really sent, because a pause is not told of its own.
- A finished result is kept apart from `taking.ts`, so losing or replacing the cube does not lose it. Before it is lost, he is asked, also on a reload.
- Start also connects. The attempt begins by itself once the cube's state is known.
- Right before saving, the pair's algorithms are read again. If another tab changed them, nothing is saved until he has seen that.
- Turns are shown by place, for the hold, and called what the cube reported. They are saved by colour.
- "Practise" makes the pair the hand-picked choice of the practice page, in place of the pairs picked before.
- Done stays where it is in every phase. It is where Start was, so a quick second tap is dropped by the double-tap guard.

## Timed solves

`src/solves/` is logic only. The files say how to use them. `src/app/solving/` joins it to the cube and the database, and `SolveScreens.tsx` in `src/ui/timer/` renders its state.

- `scramble.ts` picks a random target and gets a scramble to it from the cube's present state. The solver of `cubing` is loaded by the first `makeScramble`, and runs in a worker. Keep it out of the first load: never import `cubing/search` anywhere else. It needs `modulePreload` and the `cubing` group as they are in `vite.config.ts`: its worker must load nothing of the app. Otherwise it fails in the built app only, which the tests do not show, so try a scramble in a browser after changing either. It first asks for `search-worker-entry.js`, which is not there: that 404 is expected.
- `solve.ts` is the state machine of one solve. When its `scrambleFrom` becomes another state, make a scramble from there and pass it in. Turns before the memo go back to scrambling.
- The memo is timed by the host's clock, because only that knows when it started. The solve is timed by the cube's.
- `pairs.ts` works out the pairs afterwards, from a start state and turns with times, so also from a saved solve. A pair is not always the first 3-cycle that the turns pass through: its top says why.
- `review.ts` puts them in words for both screens: names for parity, twists and flips, the time of edges and of corners, and after a DNF the one change that would have solved it, in short points. Its top says how.
- After a solve the controller compares each pair's turns with the saved algorithms, through `reviewTake` in `src/learn/`, and offers those that are new.
- Turns are by colour. Show them with `src/algs/view.ts`.
- A solve is saved once the cube has confirmed its last turns, also if he is scrambling again or has left the page by then. If it never does, or turns were lost, it is saved as "lost-track", without turns.

## Statistics

`StatisticsPage` in `src/app/statistics/` reads what is saved, and needs no cube. All numbers are worked out in `numbers.ts`, and nothing new is saved. The screens in `src/ui/statistics/` only show them, with the parts of the algorithm screens and the pairs table of the solve's result.

- The solves are read and shown first. Reading the attempts takes long when there are many: with 20,000 about 1.5 seconds on a slow phone.
- The times of edges and corners in full solves come from `reviewSolve`. So `splits` works them out in short steps, only while Full is shown, and once for each solve per visit.
- The schedule takes longer still, so it is worked out only when he asks for the weakest pairs.
- A pair's own page is `LibraryPage` with `only`, over this page. So back leads to the list again, at its place.

## Offline use

`public/sw.js` is a service worker that stores all built files on the first visit. The plugin `offline` in `vite.config.ts` gives it the list, with a hash of each file, and starts it from both pages. It does not run in development.

- The pages always come from the network if there is one, checked with the server. Only files in `assets/`, whose name has a hash, come from the store. Keep it so: otherwise an update could be held back.
- Each version has its own store, and it is used only when every file in it has the right hash. The one before is then removed.
- To switch it off, replace the whole of `public/sw.js` with this, and change nothing else. Do not delete the file: browsers would then keep the old worker.

```js
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const ours = (await caches.keys()).filter((name) => name.startsWith("app-"));
      await Promise.all(ours.map((name) => caches.delete(name)));
      await self.registration.unregister();
    })(),
  );
});
```

## Dependencies

`public/licences.txt` is shipped with the app. It has the licences of `ts-fsrs` and its part `srs-kit`, and a test checks that it matches the versions in use.

The Bluetooth library comes from GitHub, pinned to a commit, and is built during install. After any `npm install`, run `npm test`: npm may rewrite its address in `package-lock.json` to `ssh`, and a test says how to change it back.
