# Smart Cube Trainer

Browser-based trainer for Bluetooth smart cubes. It has 3-style practice with built-in
algorithms, screens to add, import, check, edit and back up algorithms, and the Smart Cube
Lab, which shows, records and replays a cube's moves.

Requirements and preferences are in [docs/SPEC.md](docs/SPEC.md), and the code
layout is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```sh
npm ci
npm run dev
npm test
npm run build
```

Pull requests are tested and built. Each push to `main` is also deployed to
<https://itsjimzhu.github.io/>.

To refresh the Mollerz memberships page, update the local WCA results export, run the
owner's `mollerz.py` on it (not in this repo), and replace `src/mollerz/members.json` with its output.

The previous Jekyll site is kept on the `backup/jekyll-site` branch.

The app comes with 818 algorithms, in `src/storage/built-in/`. They are in this repo with
the owner's approval.

Do not commit cube MAC addresses, personal details or raw captures. The one exception is short test recordings in
`tests/fixtures/recorded/`, with the MAC address, device name and hardware
name removed. The owner approves each one before it is added.
