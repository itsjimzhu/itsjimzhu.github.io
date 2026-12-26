# Smart Cube Trainer

Browser-based trainer for Bluetooth smart cubes. Currently only a deployment check.

Requirements and preferences are in [docs/SPEC.md](docs/SPEC.md).

```sh
npm ci
npm run dev
npm test
npm run build
```

Pull requests are tested and built. Each push to `main` is also deployed to
<https://itsjimzhu.github.io/>.

The previous Jekyll site is kept on the `backup/jekyll-site` branch.

Do not commit cube MAC addresses, raw captures or personal algorithm sheets.