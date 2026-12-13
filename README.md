# cpr-music

CPR Music — a small Angular app that displays the currently playing track and recent playlist history from Colorado Public Radio (CPR).

Quick start

1. cd music-ui
2. npm install
3. npm start

Open http://localhost:4200 in your browser. The app auto-reloads on source changes.

Build

- cd music-ui
- npm run build

Tests

- cd music-ui
- npm test

Quality check (pre-PR)

- cd music-ui
- npm run check

Cloudflare Pages deployment

- Pushes to `trunk` build and deploy the app through `.github/workflows/deploy-cloudflare.yml`.
- Configure these repository GitHub Actions secrets before deployment:
  - `CLOUDFLARE_ACCOUNT_ID`
  - `CLOUDFLARE_API_TOKEN` with access to the `cpr-music` Pages project
- The Cloudflare Pages project name is `cpr-music`; the deployed build directory is `music-ui/dist/music-ui/browser`.
- The deployment workflow can also be started manually from the Actions tab.

Project layout

- music-ui/: Angular 21 UI app (source, tests, config)

Notes

- The frontend polls a CPR playlist JSON endpoint and embeds a live audio stream. The app measures stream lag to improve polling accuracy; see music-ui/README.md for architecture and implementation details.

License: See LICENSE

