# Site

Source for https://edge-cockpit.com/, deployed by `.github/workflows/pages.yml` on pushes to main that touch `site/` or `docs/`, daily, and by hand.

- `index.html` is the page, in English, as are `privacy.html` and `404.html`. `{{NAME}}` placeholders are filled by `build.py` from the latest release.
- Languages: the console's five, each in its own folder (`/pt/`, `/fr/`, `/de/`, `/es/`) with `hreflang` links and a sitemap. `site/locales/<lang>.json` maps each English run of text to its translation; the build fails if one is missing, out of date or changes the markup. `python site/i18n.py todo <lang>` lists what a language lacks. Mark text that stays as it is with `translate="no"`.
- The root page sends a visitor on to the language picked before in the globe list, else to the first of the browser's languages the site speaks. Pages in a language folder never move, so shared links open as sent. The live demo speaks the page's language.
- Screenshots and the logo come from `docs/`, fonts from the app's `@fontsource` packages.
- `site.js` swaps in the newest release at load, so the links stay right between builds.
- `recordings/` holds real game-link recordings (Settings > Game link > Record telemetry), cut and stored as changes between frames. `site.js` plays them into the live demo.

Preview: `npm ci --prefix app --ignore-scripts`, `python site/build.py _site`, then open `_site/index.html`.
