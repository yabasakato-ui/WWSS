# WORD SWITCH

A letter-switching word game playable offline against a friend or online via
Firebase. Installable PWA (service worker + web app manifest).

## Project structure

```
SSWW/
├── index.html            # App shell: all screens (home, lobby, game, profile, stats, instructions)
├── manifest.json         # PWA manifest (name, icons, theme)
├── sw.js                 # Service worker: precache + network-first / cache fallback
│
├── css/
│   └── style.css         # All styles (design tokens, layout, components)
│
├── js/
│   ├── script.js         # Main game engine: state, validation, UI, offline game flow
│   └── firebase.js       # Firebase auth, database, rooms, profiles, friends, leaderboards
│
├── assets/
│   └── icons/
│       ├── icon-192.png  # PWA icon (home screen)
│       └── icon-512.png  # PWA icon (splash / store)
│
├── firebase.json         # Firebase deploy config (points at the rules file)
├── database.rules.json   # Realtime Database security rules
└── README.md
```

### Conventions

- **HTML is the entry point.** Every screen is a `<section class="screen">` in
  `index.html`; screens are toggled by the `hidden` class via `showScreen()`.
- **All paths are relative** (`./css/...`, `./js/...`, `./assets/...`) so the app
  works from any subpath. When you add, move or rename a file, update:
  1. the reference in `index.html`, `manifest.json` or `js/script.js`,
  2. the `APP_FILES` list in `sw.js`,
  3. bump `CACHE_NAME` in `sw.js` so clients pick up the change.
- **Scripts are ES modules.** `js/script.js` imports `./firebase.js`, which
  imports Firebase SDK v13 modules straight from the gstatic CDN — no build step.
- **Config lives at the root** (`firebase.json`, `database.rules.json`) because
  the Firebase CLI expects them there when deploying `database:rules`.
- **Word-length sections:** New games can use 3-, 4-, 5-, 6-, or 7-letter words.
  The selected length is saved in this browser; online rooms store the host's
  selected length and starting word so both players use the same section.

## Running locally

ES modules and the service worker need HTTP (not `file://`). Use any static
server from the project root, e.g.:

```bash
npx serve .
# or: python -m http.server 8080
```

Then open `http://localhost:<port>/index.html`.

## Deploying the database rules

```bash
firebase deploy --only database
```

The Firebase web config in `js/firebase.js` is public by design (it identifies
the project, not authorizes access); access is enforced by
`database.rules.json`.
