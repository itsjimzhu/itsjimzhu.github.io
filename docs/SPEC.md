# Project spec

The living record of what this app is for and how it should behave. Read it before
starting work, and update it in the same PR as any change to a requirement.

This repo is public. Never record cube MAC addresses, personal details or raw
captures here. The one exception is the short test recordings described under Data.
The owner's algorithm sheets are not private: they are in the repo, with the owner's
approval of 2026-12-27, as the app's built-in algorithms.

Status labels: **Confirmed** = stated or tested by the owner. **Handover** = from the
project handover, not yet discussed further. **Default** = chosen by the developer, open to change.

## Purpose

Train 3BLD with a real smart cube and get feedback from its moves, without
resetting, scrambling or marking attempts by hand. (Handover)

Main use case: continuous 3-style practice. Show a letter pair, detect from the
cube's state whether the right 3-cycle was done, then show the next pair without
solving the cube. (Handover)

## Current phase: MVP

- The project stays in MVP mode until all the features the owner wants are delivered. Rare bugs and edge cases, such as a wrong date on the phone, are fixed after that. (Confirmed)
- Until then, prefer efficient, minimal code that works 99% of the time over handling every edge case. (Confirmed)
- Still fixed at once: anything that breaks normal use, loses or corrupts saved data, or makes private data public. (Default)
- Rare problems that are found go on a list for later, not into the current task. (Default)

## Requirements

### Platform
- Android Chrome is the primary target, probably the default way the app is used. Design and check the phone layout first. (Confirmed)
- Windows Chrome is also supported. (Confirmed)
- Target cube: GAN 12 UI. (Handover)
- Runs entirely in the browser, with no backend or accounts. (Handover)
- After one visit with internet, the whole app and the Mollerz page work without it. (Default)
  - With internet, the newest version is always used on the next load. An update never waits, and two versions never mix. (Default)
  - It can be put on the home screen as "Smart Cube Trainer", and then opens without browser bars. (Default)

### Interface
- Having to reset the cube after a disconnect is fine. It needs no special handling. (Confirmed)
- Usable one-handed in portrait, with prompts readable at a glance. (Handover)
- Colourblind-friendly: prefer blue/orange, and never rely on red versus green alone. Pair colour with text or icons. (Handover)
- The look is inspired by csTimer: the owner chose design B, in light. Nothing is copied from csTimer. (Confirmed)
  - Words, with orange for careful and blue for go. Not red and green. (Confirmed)
  - All pages share one set of colours, type and buttons, in `src/look.css`. There is no dark theme. (Default)
- The timer page is the default page. At the top it has Edges, Corners and Full, and a switch to alg training. Everything else is in the sidebar. (Confirmed)
  - The switch has two tabs, Solve and Alg training. The app opens on Solve the first time, and after that on what was used last in that browser. (Default)
  - The sidebar has Statistics, Algorithms, Add an algorithm, Lab, Settings and Mollerz memberships. On a phone a menu button opens it. (Default)
  - During a round only the round is on the screen: the last result, the cube, the letters, and Show, Skip, Retry and Stop. (Default)
  - The deployment check is at the bottom of the Lab. (Default)
  - The cube on it is static for now, and the user can turn it to the angle they prefer. (Confirmed) It is dragged with a finger or the mouse, the angle is remembered in that browser, and "Reset view", shown only when it is turned, puts it back. It changes only the picture, and a drag never counts as a tap. After a change of the solving orientation the picture starts from that one. (Default)
- The spacebar or a tap starts, and the cube does the timing. (Confirmed)
  - In alg training they start a round, pause it and go on. They act on release, and the screen says "Let go" until then. (Default)
  - The tap is anywhere on the middle of the screen. The spacebar does nothing special in a text field or behind an open menu. Two within half a second count as one. (Default)
- The live cube is a 3D render. (Confirmed)
  - It looks like a stickerless cube, with top, front and right showing, and its sides turn as they are turned. (Default)
  - Without a gyro it stands in the solving orientation. It can be dragged to see the other sides, and Reset puts it back. When it starts to follow a gyro, a drag ends. (Default)
  - With a gyro it follows the user's hands, about 1/8 of a second late. Reset puts it in the solving orientation, and following can be switched off. (Default)
  - The gyro only turns the picture. It never changes the cube's state, the solving orientation, a judgement or a recording. The screen says that the position is approximate, and drift is not corrected silently. (Default)
  - The flat picture, with all six sides at once, is one tap away. The choice is remembered in that browser. (Default)
  - Following the gyro and the flat picture are only in the Lab. On the timer page a tap on the cube counts as a tap on the middle. (Default)
- The sticker colours match a production GAN cube, and are not dull. This comes before the largest difference in brightness between them. (Confirmed)
  - They are vivid, close to those measured in product pictures, and the same everywhere in the app. Where there is room, green is kept away from orange and yellow for red-green colour blindness. (Default)
- The picture of the cube has only colours, without letters on the stickers. (Confirmed)
  - Screen readers still get a description of all six sides in the solving orientation, the same for the 3D and the flat picture. (Default)
- The app says "solving orientation" or "orientation" for how the cube is held to solve it, never "hold". (Confirmed)
  - "Hold the cube still" stays, because that is an instruction. (Default)
- The solving orientation can be set, and the picture shows the cube in it from the start. (Confirmed)
  - It is the same setting as for practice, in the whole app. The Lab can change it too, in two taps. (Default)
  - It can be seen and changed on the home page before the first scramble, for example by turning a cube, so that the app can be shared with cubers who solve in another orientation. Scrambles are done in the solving orientation, not in the WCA one. (Confirmed)
  - It is written above the scramble, and under Connect cube while no cube is connected. Change opens a 3D cube that is turned by dragging and settles in the nearest of the 24 orientations. The colours can be tapped too. Nothing changes before "Use this". (Default)
  - Before the first scramble or round, Solve and alg training ask what is still open: "Is this your solving orientation?", then "Which letters do you use?", and then "Which buffers do you use?". All are saved together, so whoever leaves in between is asked all of them again. An answer counts on both tabs. (Default)
  - The orientation is asked until it is chosen, there, in Settings or in the Lab. The letters are asked if none are saved and there is no saved solve and no saved attempt. The same goes for the buffers. So whoever already used the app keeps both without a question. Settings and the Lab ask nothing. (Default)
  - After a change the same scramble is written in the new orientation. It cannot be changed while the clock runs. (Default)
  - It is only a way of looking. Tracking, recordings and exports stay as the cube reports them. (Default)
  - The Lab names turns in that orientation, and gives the cube's own names in the details. Files keep the cube's own names. (Default)
  - Without saved data the Lab uses the usual orientation and says so. (Default)
- The back gesture first closes what is open on a page, also the menu or a round on the timer page, and typed text that can still be saved is not lost without a question, also on a reload. (Default)
- The cube stays connected on every page until the user disconnects it, connects another or closes the app. (Default)
- The timer page says whether a cube is connected. A tap there connects one, or opens its status with Disconnect. (Default)
- The simulated cube and replays exist only in the Lab, and end when it is left. (Default)
- The screen is kept awake only on pages that use the cube. (Default)

### Training
- Judge attempts by the full cube state, not by matching move notation, so any correct algorithm counts. (Handover)
- Reject inverse cycles, wrong orientation and unintended changes to other pieces. (Handover)
- Inferred slices, wide moves and rotations must never change the tracked cube state. (Handover)
- Buffers: UF for edges and UFR for corners. (Confirmed)
- Lettering: A to X, four letters per face in the order U F R B L D, clockwise on each face from its top left. D is read after an x2. The sticker is named by its own face first. (Confirmed)
  - Edges: UB UR UF UL = ABCD, FU FR FD FL = EFGH, RU RB RD RF = IJKL, BU BL BD BR = MNOP, LU LF LD LB = QRST, DF DR DB DL = UVWX
  - Corners: UBL UBR UFR UFL = ABCD, FUL FUR FDR FDL = EFGH, RUF RUB RDB RDF = IJKL, BUR BUL BDL BDR = MNOP, LUB LUF LDF LDB = QRST, DFL DFR DBR DBL = UVWX
- Before the page is shared, others can switch from the owner's lettering to Speffz, or to sticker names instead of letters, such as UFR-DBL or LU-DR. (Confirmed)
  - Speffz is A to X in the same way on each face, with the faces in the order U L F R B D, as on [its wiki page](https://www.speedsolving.com/wiki/index.php/Speffz). (Default)
  - Settings has three ready choices, Speffz, U F R B L D and Sticker names, each with an example. The owner's stays the one for who has not chosen. Single letters can still be edited, and that shows as "Your own letters". (Default)
  - With sticker names a pair is shown as its two targets, without the buffer, everywhere that letters are shown. (Default)
  - A choice is used at once and changes only how pairs are called, so no progress is lost. The user's own letters are replaced only after a question, because the app does not keep them. (Default)
  - A pair is found by typing its names, with or without a hyphen. In a sheet, names as headings always work. Letters as headings are read with the letters chosen in Settings. (Default)
  - "Say the pairs" spells the names, such as "U B L, D B L". (Default)
- Letter pair AB means the cycle buffer to A to B: the piece in the buffer goes to A, the piece at A goes to B, and the piece at B goes to the buffer. (Confirmed)
- A new algorithm or commutator can be added to training by doing it on the smart cube. The app notes the moves and saves them. (Confirmed)
  - The app works out the pair from the start and end states, and saves only after the user confirms. It saves nothing if moves may have been missed. (Default)
  - The face turns the cube reported are the saved record. Any slice, wide-move or bracket notation shown with them must have the same effect. (Default)
  - It can be started from any state of the cube. The app says when to go. (Default)
  - If a pair has algorithms already, a new one is added beside them, and the main one changes only if the user chooses that. (Default)
  - An algorithm with the same turns as a saved one is not saved again. (Default)
  - Save works only after the result has been shown for a second, because it is where Done was. (Default)
  - A finished algorithm that is not saved is not lost without a question. (Default)
  - A pair that was just added can be practised at once, and the user's own choice of pairs is kept. (Default)
  - A commutator that the app suggests may be worded differently from how the owner would write it. (Confirmed)
- Buffers and lettering are settings, with the values above as defaults. (Default)
  - The question about the buffers has the same choices as Settings, one for corners and one for edges. UFR and UF are marked, and Continue confirms them. With another one it says that the built-in algorithms are for UFR and UF, that timed solves work with any buffer, and that alg training needs the user's own algorithms. (Default)
- The owner's solving orientation is white on top and orange in front. (Confirmed)
  - The solving orientation is a setting, and that is its starting value. The cube reports turns by colour, so pairs can only be judged in a known orientation. (Default)
  - The app asks the user to confirm the solving orientation, and says which one it assumes until then. (Default)
- An attempt is accepted at the first exact match. (Default)
- After a false start and a pause, an attempt may also be judged from the paused state. It then counts as correct and is marked as recovered. (Confirmed)
- Undoing a mistake is not an attempt. If a second mistake cannot be told apart from undoing the first, the app shows "Undone" and does not count it. (Confirmed)
- Turns that are put back before a pair are not in its times: turning time starts at the first turn of the pair. The recall lasts until then, but is not compared with others. A false start that is not put back is marked as before. (Default)
- New pairs keep coming while missed ones wait to return, without a limit. (Confirmed)
- The owner asked for spaced review for learning algorithms: each pair comes back about when it would be forgotten. (Confirmed)
  - Practice suggests what is due today, weakest first, then a few new pairs, within the minutes the user chooses: 5, 10 or 20. New ones wait if not everything due fits. (Default)
  - This round ends by itself once each pair was right from memory. A missed one comes back in the same round, and again the next day. (Default)
  - A pair that is right comes back after about 2 days, then 11, then 46, and at least every 90 days. (Default)
  - Only the first try after 8 hours without a pair decides when it returns. Repeats do not. (Default)
  - There are no buttons for easy or hard. The grade comes from the result and from the user's own usual times. Looking at the algorithm counts as a miss. Lost connections count for nothing. Nor do three or more wrong pairs in a row that are right in one other solving orientation, with the one that is stopped to change it. (Default)
  - A pair and its inverse are separate, and are kept at least 3 pairs apart while others are left. (Default)
  - A new main algorithm starts its pair again, if the one before still exists and has other turns. So deleting a sheet and importing it again keeps all progress. (Default)
  - The last new pair of a round may take up to half its time longer than the minutes chosen. (Default)
  - The limit for new pairs is for the day, corners and edges together. Pairs that were tried but never right do not keep other new ones out. (Default)
  - Practice with a date in the future makes no pair new, and hides none before that date. Once the date has come, it counts as practice on that day, so a few pairs can come back later than they should. (Default)
  - The schedule is worked out from the attempts, and is not saved. (Default)
- For an owner who knows many algorithms already, a sorting round asks each pair once. (Default)
  - Skip is called "Don't know" there. Those pairs become new, and are taught a few a day. Elsewhere Skip says nothing about the pair. Retry takes an accidental "Don't know" back. (Default)
  - Of the pairs that were right at their very first try, at most 25 come back on one day, those that took longest to recall first. (Default)
  - A pair and its inverse are never in the same sorting round. The user can stop at any time, and no pair with a result is asked again. (Default)
- The weakest pairs can be practised at any time: those most likely forgotten by now first. (Default)
- Practice opens on Today until the user chooses something else. It says how many pairs there are to review and how many new ones, and about how long that takes. The minutes are remembered. (Default)
  - Corners and edges are separate rounds. After one, the app says what is still to do today, of either kind, or "Done for today" with the first tries and tomorrow's number, if it is not zero. (Default)
  - Sorting is offered there while some pairs were never asked. Stop is always on the screen in both kinds of round. (Default)
  - If there is nothing to review, the weakest pairs are offered. (Default)
  - After a change of orientation, or with another cube, a round goes on with the pairs that are left. (Default)
  - A pair's page says "New", "Due" or the date of its next review. The day changes at 4 in the morning. (Default)
- For the other choices, practice suggests 15 pairs at a time, those never got right first. It goes on until the user stops it. (Default)
- An attempt with the algorithm shown is not counted as right. (Default)
- The end of a round shows the median and an average in a table, in the style of Statistics, and the rest as short bullet points. (Confirmed)
  - The rows are recog and turning, without recog if there is only one pair. The average leaves out the best and the worst, and needs three times. What is zero is left out. (Default)
  - The ends of a speed drill and of a comparison have the same style. (Default)
- Hiding the page or locking the phone pauses practice, and it goes on by itself. (Default)
- A pause of 1 second decides what was done. The longest one measured inside an algorithm was 864 ms. (Default)
- The solving orientation that is shown as chosen is the one that is used. In alg training the colour in front is chosen last and is used at once, and nothing starts before that. (Default)
- If three wrong pairs in a row are all right in one other orientation, the app says so and offers that one. It never changes it by itself. (Default)
- Algorithms and history are stored by sticker name, and letters are added for display and export. (Default)
- After a pause in an incorrect attempt, identify what was actually done, such as the inverse cycle. (Default)

### More ways to practise

Requested by the owner, in the order in which they are built. Spoken pairs, timed solves, the speed drill, statistics, comparing algorithms and the review of a solve exist.
- Spoken pairs: the app says the two letters of each new pair, and "DNF" for a mistake, and nothing else. (Confirmed)
  - It is a switch on the practice setup screen, off at first and remembered in that browser. It is hidden if the browser cannot speak. (Default)
  - A new message cuts off the old one. The recall starts when the pair is shown, as without speech. (Default)
- Speed drill: one pair several times in a row, with each time, the best, and where the user pauses. (Confirmed)
  - It starts from a pair's page and goes on until the user stops it, with a tap, the spacebar or Stop. The algorithm is shown all the time, and nothing is spoken. (Default)
  - The time is the turning time. The average of 5 is the WCA one: the last five without the best and the worst. Wrong tries and those with a false start have no time. (Default)
  - The average at the end leaves out the best and the worst too. (Confirmed)
  - The longest pause of each try is marked in the algorithm with its length. At the end the app says where it was in most tries. (Default)
  - The tries are saved, but count for nothing in spaced review, right or wrong. Nor do they make a pair missed or slow. (Default)
- Comparing algorithms: two or more for a pair, and which is faster for the user. (Confirmed)
  - It starts from the page of a pair with two or more algorithms. Of more than two, the user picks two. (Default)
  - It is a speed drill with the two, called A and B, in turn. After a try without a time the same one comes again. A try counts for the one whose turns were done, and for neither if they are other turns. (Default)
  - For each it shows the tries with a time, the best, the average without the best and the worst, and the longest pause. (Default)
  - It says which is faster, and by how much, from 5 tries of each. If the difference is smaller than the spread of the times, which is the larger of the two standard deviations, it is "Too close to tell yet". (Default)
  - At the end the faster one can be made the main one. Nothing changes by itself. The tries count for nothing in spaced review, but a new main algorithm starts its pair again, as always. (Default)
- History and statistics. (Confirmed)
  - One page, Statistics, with two parts: Solves and Pairs. (Default)
  - It is made of compact tables, inspired by csTimer, with few words. (Confirmed)
  - Solves, for Edges, Corners or Full: the best and the rolling single, average of 5 and average of 12, for the total time and for its splits. (Confirmed)
    - The splits are memo and solve, and in Full also edges and corners. Best is the best average of any 5 or 12 solves in a row, rolling that of the last ones. (Default)
    - The only explanation is "Averages are rolling." (Confirmed) How many were solved is shown too, and a line of the last 50 times. (Default)
    - The edges and corners times are worked out from the saved turns when Full is shown, after the rest is on the screen. (Default)
  - An average leaves out the best and the worst, as the WCA does. A DNF counts as the worst, so with two the average is a DNF. A solve that lost track of the cube is a DNF too. The splits of a DNF count as a DNF. (Default)
  - All solves are listed in a table. (Confirmed) It is newest first, with number, time, average of 5 and of 12, memo and solve. On a phone the memo and the solve are under the time. One opens with its scramble and pairs, and can be deleted after a question. (Default)
  - Reset deletes the saved times. (Confirmed) It deletes all solves of the kind that is shown and nothing else, after a question with their number. (Default)
  - Pairs, for corners or edges: how many are known, the share right at the first try, and the median recall and turning times, for the last 7 days and the 7 before. Known means right from memory at least once. A first try is one after 8 hours without that pair, also of a new pair. (Default)
  - The pairs that were tried are in a table with recall, turning, time and share right, by slowest, most missed or weakest, from the last 10 tries of each. A tap opens the pair's own page. (Default)
  - Speed drills count only for turning times. (Default)
- Corners-only and edges-only solves: a scramble to a state with only those unsolved, then the solution is timed. (Confirmed)
  - The scramble starts from the cube's present state, so the cube need not be solved first. There is no parity, but twisted or flipped pieces can come up. (Default)
  - The time before a pair is called "Recog". (Confirmed)
  - The clock stops when the cube is solved. The memo, each commutator and the gaps between them are timed. (Default)
  - Edges, Corners and Full work the same way. The next turn of the scramble is shown, and after a wrong turn the one that takes it back. After more than one wrong turn there is a new scramble. (Default)
  - When the scramble is done, space or a tap starts the memo, and the first turn starts the solve. Meanwhile only the time, the word Memo or Solve, the cube and a Stop button are shown. (Default)
  - Stop, Escape or back ends it as a DNF, also in the memo. The pairs that were done are shown. So does a lost connection. (Default)
  - Turns that fit no pair are called "Other", such as a mistake. A twist, a flip and parity have their own names. (Default)
  - Every solve is saved, also a DNF, and is in the backup. The pairs are worked out again from its turns. (Default)
  - The pairs are recognised whatever algorithms the user knows, and without pauses. No algorithm sheet is needed. (Confirmed)
  - If the cube ends solved, pairs that bring pieces home count for more than pauses. After a mistake only the turns and the pauses decide. (Default)
  - Two pairs in a row that share a letter are together one cycle. A stretch of more than 16 turns that can be cut into two whole pairs is therefore two, and one of more than 30 turns is never a single pair. (Default)
  - An algorithm that is new for its pair is offered under that pair in the result, with a notation, its time and Save. (Confirmed)
  - It is saved beside the others and does not become the main one, unless the pair has none. Nothing is saved by itself, and the offers are gone with the next scramble. (Default)
  - It is not offered if a turn was taken back at once, if the pair brought no piece home, or if no commutator notation is found for it. (Default)
  - Without a cube the page only offers to connect one. (Default)
- Full blind solve review: memo and execution, the commutators done with their times, and where a failed solve went wrong. (Confirmed)
  - It is on the result screen, and on any older solve opened in Statistics. It is worked out from the saved turns, and nothing more is saved. (Default)
  - Named besides the pairs: parity, with the letters of the corner and the edge that change places with the buffers, two or three corners twisted in place, and two or four edges flipped in place. (Default)
  - Pairs and "Other" are numbered. In Full, edges and corners have a heading each with their time, pauses included. Parity, a twist and a flip count to the part in which they were done, so a flip after the corners starts no second heading. (Default)
  - After a DNF it is in short points under "Mistakes", such as "Pair 4: did IL instead of LI". (Confirmed)
  - It names the one change that would have solved the cube: another pair, one too many, one missing, or the same for parity, a twist or a flip. The app says what would have solved it, not why it went wrong, because the cube cannot know. (Default)
  - Of several such changes it takes the one after which the pairs bring the most pieces home. Then the inverse comes first, then one other letter, then the rest. (Default)
  - If several are equally good, or none fits, it does not guess and says what is left, such as "3 corners" under "Left on the cube". (Default)
  - If one missing, doubled or reversed turn broke an algorithm, that turn is named. After a slice in that algorithm only the pair is named, because the faces then have other names in the user's hands. (Default)
- No syncing between devices for now. (Confirmed)

### Built-in algorithms
- The owner's 818 checked algorithms are the app's defaults: 378 for corners from UFR and 440 for edges from UF. So practice works at once, without importing anything. (Confirmed)
- If nothing was ever saved, they are put in by themselves, in one step, when Practice, Algorithms or Add an algorithm is first opened, and the app says so in one line. Alg training first asks for the buffers. After a first solve they are put in without a message. (Default)
- They never overwrite, repeat or bring back anything. What was edited stays, and what was deleted stays deleted, also after an update of the app. (Confirmed)
- If there are algorithms or attempts already, the set is only offered. It fills pairs that have none, or adds alternatives beside the user's own, which stay the main ones. (Default)
- They are only for the buffers UF and UFR. With another buffer the app says so and does not add that kind. Other letters make no difference. (Default)
- One from the set is marked as built-in until it is edited, or until the user imports a sheet that has the same one. It then counts as the user's own, and stays the main one if it was. The app says so before and after saving. (Default)
- One from an earlier version of the app is called that. The newer one is only offered. (Default)
- A pair's built-in algorithm can be put back as its main one, beside the others. The whole set can be removed after a question, which leaves the user's own. If a pair then has no main one, the user's oldest becomes it: of one sheet, the first. (Default)
- If a backup is loaded where there are only built-in algorithms, its list takes their place, so that a new device gets the user's own list. A backup without algorithms leaves them. The app says how many come in that were not here, which may be ones that the user deleted, and how many go. (Default)
- Built-in algorithms alone are no reason to remind about a backup. (Default)

### Data
- History stays on the device, with export and import. PC and phone histories are separate. (Handover)
- Exports should be easy to analyse in Python. (Handover)
- Algorithm sheets are imported as CSV grids, one for corners and one for edges. The column is the first letter of the pair, the row is the second, and same-piece cells are blank. (Confirmed) Two header rows and two header columns give the sticker names, then the letters. The buffer's own letters are left out.
- Sheet import checks every algorithm against its pair and lists the ones that do something else. It never changes them silently. (Default)
- If a sheet has several algorithms for a pair, the first becomes the main one unless the pair has one already, and the app says so before saving. (Default)
- A backup that had to leave out damaged data does not count as complete. (Default)
- Before a backup is loaded, the app says what will be added, kept or deleted. (Default)
- The app reminds about backups at most once a week, and only if something changed. (Default)
- The MAC address is entered in the app, stored only in that browser, and left out of exports. (Default)
  - Where to find it is explained under the field, and is open as long as no address is saved. (Default)
- Short cube recordings may be committed as test data in `tests/fixtures/recorded/`, with the MAC address and device name removed. The owner approves each one before it is added. (Confirmed) The hardware name is removed too, because it can contain part of the MAC address. (Default)

### Side page: Mollerz memberships
- A page lists every WCA competitor with a Platinum, Opal or Diamond Mollerz membership, with their WCA ID. The app's home page links to it. (Confirmed)
- It replaces [the original list](https://sam596.github.io/WCA-Stats/mollerzmembership/Bronze), which is no longer updated, and keeps its rules. (Confirmed)
- Face Turning Octahedron counts from 2 January 2027, when it becomes an official event. A table from an older export does not have it, and the page says so. (Confirmed)
- Clock stops counting after the World Championship in July 2027. (Confirmed)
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
- Which pairs to train first.

## Change log
- 2026-12-27: Spec created. Android confirmed as the primary target. Finding the cube confirmed on Windows and Android.
- 2026-12-27: Short, sanitised cube recordings allowed as test data, each one approved by the owner.
- 2026-12-27: Buffers, lettering, pair direction and algorithm sheet layout confirmed.
- 2026-12-27: Adding an algorithm by doing it on the cube requested.
- 2026-12-27: Mollerz membership side page requested.
- 2026-12-27: Solving orientation confirmed as white on top and orange in front. It was assumed to be green in front.
- 2026-12-27: Confirmed: recovered attempts count as correct, "Undone" for a mistake that looks like undoing, no limit on new pairs, and commutators in other words.
- 2026-12-27: Face Turning Octahedron counts for Mollerz memberships from 2 January 2027, and Clock until the World Championship in July 2027.
- 2026-12-27: Defaults added for confirming the solving orientation, backups, leaving a page, and the cube and screen between pages.
- 2026-12-27: After trying the Lab with the real cube: only colours on the picture, and a solving orientation that can be set and is shown from the start. The Lab's picture no longer always has green in front.
- 2026-12-27: Defaults added for practice, for adding an algorithm, for turns put back before a pair, for offering another orientation, and for incomplete backups and sheets with several algorithms for a pair.
- 2026-12-27: Confirmed: the app says "solving orientation" or "orientation", not "hold". The CSV export uses it too.
- 2026-12-27: A 3D render of the live cube, and the colours of a production GAN cube, requested. The vivid colours replace the darkened ones that were chosen for their difference in brightness. Defaults added for following the gyro, Reset and the flat picture.
- 2026-12-27: The owner said that the algorithms are not private and can be the app's defaults. The rule against full algorithm sheets no longer applies to this set, which is now built in.
- 2026-12-27: Default added for the 3D cube: a drag ends when it starts to follow a gyro. The sentence on where the colours come from is corrected.
- 2026-12-27: Spaced review requested. Defaults added for today's list, grades, sorting and the weakest pairs. The screens for them do not exist yet.
- 2026-12-27: Spaced review: importing a sheet again, a wrong solving orientation, an accidental "Don't know" and a wrong date no longer cost progress. The limit for new pairs is for the day.
- 2026-12-27: Confirmed: MVP mode until all wanted features are delivered, with minimal code, and rare edge cases later. Also confirmed: having to reset the cube after a disconnect is fine.
- 2026-12-27: Defaults added for the screens of spaced review: Today, sorting, the weakest pairs and the next review on a pair's page.
- 2026-12-27: Features added for the MVP: spoken pairs, speed drill, comparing algorithms, corners-only and edges-only solves, and full blind solve review. No syncing for now.
- 2026-12-27: Spoken pairs exist. Confirmed: they are kept simple, with only the letters and "DNF".
- 2026-12-27: Confirmed: the look is inspired by csTimer, design B in light, with words plus orange and blue. The timer page is the default page, with Edges, Corners and Full, a switch to alg training, and everything else in the sidebar. The spacebar or a tap starts, and the cube does the timing. Defaults added for the tabs until solves exist, the round, and the cube on that page.
- 2026-12-27: Timed solves exist for Edges, Corners and Full, and the app opens on Solve. Defaults added for the scramble, giving up, saving and the page without a cube. Backups have a new version, and older ones still load. Confirmed: the cube on the timer page is static for now, and can be turned by the user.
- 2026-12-27: The speed drill exists. Defaults added for its start and stop, its times, the pauses, and that it counts for nothing in spaced review.
- 2026-12-27: Statistics exist. Defaults added for the two parts, the averages, the two weeks and the order of the pairs.
- 2026-12-27: Confirmed: pairs in a solve are recognised without an algorithm sheet, and new algorithms are offered after it. Defaults added for how pairs are told apart, and for when an algorithm is offered and how it is saved.
- 2026-12-27: Defaults added: two pairs that share a letter are told apart, and an algorithm without a commutator notation is not offered. The speed drill's average of 5 is now the WCA one.
- 2026-12-28: Confirmed: the solving orientation can be changed on the home page, for example by turning a cube, before the app is shared with others. Scrambles are done in it, not in the WCA orientation. Defaults added for the line above the scramble, the chooser, the question on a first visit and the angle of the picture after a change.
- 2026-12-28: Confirmed: a choice between the owner's letters, Speffz and sticker names. Defaults added for the choices in Settings, finding pairs, sheets and speech.
- 2026-12-28: Comparing algorithms exists. Defaults added for taking turns, which one a try counts for, when one is called faster, and making it the main one.
- 2026-12-28: Offline use exists, and the app can be put on the home screen. Defaults added for both.
- 2026-12-28: The four features above are joined. Defaults added for one first question, the orientation and then the letters, and for "Reset view" on the home page.
- 2026-12-28: Default changed: alg training asks the first question too, and the letters are asked of everyone who never chose any and has no saved solve or attempt, also if the orientation is already chosen.
- 2026-12-28: The review of a solve exists. Defaults added for the names of parity, twists and flips, for the time of edges and of corners, and for the sentence after a DNF.
- 2026-12-28: The review of a solve is joined with the features above. Its sentences use the chosen letters or sticker names, and the solving orientation. Default changed: a twist or a flip starts no heading of its own.
- 2026-12-28: Defaults added: the first questions ask for the buffers too, with UFR and UF marked, and say what the built-in algorithms are for. The help for the MAC address is open until an address is saved.
- 2026-12-28: The review of a DNF is in short points instead of a sentence. (Confirmed)
- 2026-12-28: Statistics are compact tables: best and rolling single, average of 5 and of 12 for the total and its splits, and the solves in columns. "Gap before" is now "Recog". Reset deletes the times. (Confirmed) Defaults added for the splits, for what Reset deletes, and for the layout on a phone.
- 2026-12-28: The end of a round in alg training is a table with the median and an average, and short bullet points. (Confirmed) Defaults added for its rows, for the average, and for the ends of a speed drill and of a comparison. The speed drill's average now leaves out the best and the worst. (Confirmed)
