# Integrating misospace/ui

This page explains how consumer applications use the shared design system.
It covers pinning released assets, integrity checks, build-time bundling,
theme behavior, and the accessibility and layout expectations that come with
the primitives.

This repository ships design assets only: plain CSS, one small theme script,
and documentation. It is not a component framework. You do not install it at
runtime. It is not a service you call. Applications keep their own component
implementations. They borrow this repository's visual language.

## What ships

The `design/` directory is the entire public surface.

| File | What it is |
| --- | --- |
| `design/tokens.css` | `--ms-*` custom properties: colors for both themes, typography, spacing, radii, control metrics, shell metrics, and status colors. The file has no element selectors, so loading it cannot restyle your page by itself. |
| `design/primitives.css` | `ms-*` classes: button, badge, card, input, table, and the opt-in application shell (header, navigation, actions, main, footer). Load tokens.css first. |
| `design/theme.js` | Light/dark/system handling with no dependencies. It exposes `window.msTheme`. |

Everything else in this repository, including the reference page, exists for
humans and maintainers.

## Versioning

The design system follows semantic versioning against the `design/` surface.

- Additive changes (new tokens, new `ms-*` classes, new optional `msTheme`
  methods) ship as minor releases.
- Breaking changes (renamed or removed tokens and classes, changed class
  behavior, token values that change rendered output) are marked BREAKING in
  the commit message. Before 1.0, release-please emits breaking changes as
  minor bumps (`bump-minor-pre-major`). Read the release notes, not only the
  version digits.
- Patches carry fixes that do not change the contract, such as comments,
  docs, and non-visual corrections.

Released tags and their assets never change. A tag is never re-pointed or
deleted. Corrections ship as new versions.

The release workflow enforces this. It never replaces an asset that the
release already carries. If one of the two assets is missing, the workflow
adds it only when the new build and the published asset agree. If they
disagree, the workflow fails and the release keeps the published asset.
Consumers therefore see the same bytes for a given version. A rebuild after
a runner change never changes them.

## Pinning a version

Pin an exact version. Never track a floating tag like `main` or `latest`.

1. Pick the release you want on the GitHub Releases page for this repository
   (tag `vX.Y.Z`).
2. Record the version and its SHA-256 digest together in your repository, in
   a lock file, a variable, or a comment. The digest comes from the release's
   `.sha256` asset (see Verifying integrity below). Use whatever fits your
   build.
3. Bump the pin deliberately, through a normal PR. Version and digest move
   together.

If your repository uses Renovate, a custom manager can propose pin bumps:

```json5
{
  customManagers: [
    {
      customType: "regex",
      fileMatch: ["ui-version.txt"], // wherever your pin lives
      matchStrings: ["misospace/ui (?<currentValue>\\d+\\.\\d+\\.\\d+)"],
      datasourceTemplate: "github-releases",
      depNameTemplate: "misospace/ui",
      packageNameTemplate: "misospace/ui",
    },
  ],
}
```

Renovate can propose the version bump. The pinned digest update stays a
deliberate step in the same PR: fetch the new release's `.sha256` asset and
record it next to the new version.

## Verifying integrity

Every release attaches two assets to its GitHub Release.

| Asset | Purpose |
| --- | --- |
| `misospace-ui-X.Y.Z.tar.gz` | The `design/` directory plus a generated `manifest.json`. |
| `misospace-ui-X.Y.Z.tar.gz.sha256` | The SHA-256 digest of the tarball, published with the release. |

The digest file travels with the release, and that is exactly why it is not
enough on its own. Checking your download against it proves the transfer
completed intact, but an attacker who can replace a release asset can replace
the digest file too. The contract therefore requires a consumer-pinned
digest: you record the expected SHA-256 in your own repository at pin time,
and your build checks every download against that value.

Record the digest next to the version (see Pinning a version above). At pin
time the digest comes from the release's `.sha256` asset:

```sh
curl -fsSLO "https://github.com/misospace/ui/releases/download/v0.1.0/misospace-ui-0.1.0.tar.gz.sha256"
```

Then verify the download against your pinned digest before you extract it.
A mismatch must fail your build:

```sh
sha256sum --check <<< "${EXPECTED}  misospace-ui-0.1.0.tar.gz"      # Linux
shasum -a 256 --check <<< "${EXPECTED}  misospace-ui-0.1.0.tar.gz"  # macOS
```

Never fall back to the downloaded `.sha256` file when the pinned digest does
not match. That fallback would reintroduce the trust problem the pin exists
to solve.

Inside the tarball, `manifest.json` maps every shipped file to its SHA-256
hex digest, an SRI integrity string (`sha256-...`), and its byte size. SRI is
the Subresource Integrity string that browsers check on `<link>` and
`<script>` tags. The manifest only travels inside the tarball, so verify the
tarball against your pinned digest before you trust anything in it.

```json
{
  "version": "0.1.0",
  "files": {
    "design/primitives.css": { "sha256": "...", "sri": "sha256-...", "size": 5120 },
    "design/theme.js": { "sha256": "...", "sri": "sha256-...", "size": 2048 },
    "design/tokens.css": { "sha256": "...", "sri": "sha256-...", "size": 4096 }
  }
}
```

If you reference files directly instead of bundling them, put the manifest's
SRI strings in the `integrity` attribute of your `<link>` and `<script>`
tags. Take the SRI value from the manifest of the exact version you pinned.
Do not compute it from a file you have not verified.

## Bundling at build time

Fetch the pinned release in your build, verify it against your pinned digest,
and vendor the files. The recipe is fail-closed. A failed download or a digest
mismatch ends the recipe with a nonzero status, and the recipe never extracts
the tarball, even in a shell that runs without `errexit`:

```sh
VERSION=0.1.0
EXPECTED="<digest pinned in your repository, never taken from the download>"
BASE="https://github.com/misospace/ui/releases/download/v${VERSION}"
curl -fsSLO "${BASE}/misospace-ui-${VERSION}.tar.gz" &&
sha256sum --check <<< "${EXPECTED}  misospace-ui-${VERSION}.tar.gz" &&
tar -xzf "misospace-ui-${VERSION}.tar.gz"   # yields design/ + manifest.json
```

The `&&` chain is the guard. If `curl` or `sha256sum` exits nonzero, the shell
skips `tar`, so no files are extracted. The chain then ends with the nonzero
status of the failed step. Keep the `&&` when you adapt the recipe. Separate
lines without the guard let a mismatch fall through to extraction.

On macOS use `shasum -a 256 --check` in place of `sha256sum --check`. The
substitution keeps the recipe fail-closed: a mismatch still skips extraction
and ends the recipe with a nonzero status.

Then embed the vendored files the idiomatic way for your stack.

- Go: use `//go:embed` on the `design/` directory (or your copy of it under
  `web/vendor/`) and serve the files with your existing static-file handler.
  The Go toolchain never needs Node.js.
- Python (Flask/Jinja): keep `design/` in your package or a `static/`
  directory collected at build time, and reference it with
  `url_for("static", ...)`. The Python toolchain never needs Node.js.
- Node/Next.js: copy the files into your static asset pipeline and let your
  bundler process them like any other CSS or JS.
- Any other stack: the files are plain CSS and JS with no build step. Copy
  them where your server serves static assets.

The contract guarantees for every stack:

- No runtime dependencies. Nothing in `design/` imports, fetches, or needs
  anything at runtime. No CDNs, no network fonts, no loaders.
- No external resources. `design/*.css` contains no `@import` and no
  `url()`. `theme.js` makes no network calls. CI enforces both rules.
- No synchronized deployments. Consumers upgrade the pin on their own
  schedule. An old pin keeps working forever because tags never change.
- Namespace safety. All classes carry the `ms-` prefix, all custom properties
  carry the `--ms-` prefix, the dark class is `ms-dark`, and the storage key
  is `misospace-ui-theme`. Collisions with consumer styles are not expected.
  If you find one, it is a bug in this repository.

Fonts are the one deliberate exception. The typeface stack names Inter first,
but Inter itself is not shipped. If you want Inter, host the font files in
your own build. Otherwise the stack falls back to the system UI font.

## Theme behavior

- The dark palette applies through the `ms-dark` class. Add the class to
  `<html>` to theme a whole document, or to any wrapper element to theme a
  subtree. The reference page shows both.
- `design/theme.js` implements the light/dark/system convention. The stored
  preference under the `misospace-ui-theme` localStorage key is one of
  `light`, `dark`, or `system`:
  1. An explicit `light` or `dark` preference wins, and it ignores OS changes
     made while the page is open.
  2. `system` is the canonical "no override". It is what you get with no
     stored preference, and selecting it clears any override: the OS setting
     (`prefers-color-scheme: dark`) applies, and the page follows OS changes
     while it is open.
  3. A stored value outside those three is treated as absent, so corrupt
     storage falls back to `system`. If localStorage is unavailable, the
     preference applies for the page view only.
- Load `theme.js` synchronously in `<head>`, before first paint. That way the
  dark class lands before anything renders, and there is no flash of the
  wrong theme. The script touches only `document.documentElement`. Keep it a
  same-origin script file, never an inline copy, if your CSP forbids inline
  scripts.
- The API on `window.msTheme` separates the selected preference from the
  resolved theme:
  - `init()` applies the resolved theme. It runs automatically when the
    script loads.
  - `getPreference()` returns the selected preference: `"light"`, `"dark"`,
    or `"system"`.
  - `resolve()` returns the effective theme, `"light"` or `"dark"`.
  - `set(pref)` persists and applies a preference.
  - `toggle()` flips the resolved theme and stores it as an explicit
    preference.
  Wire your own controls to `set()` and `getPreference()`. The reference page
  is a worked example of a three-way switch.
- Run one theme mechanism per app. If your app already has one (Dispatch
  today uses the `.dark` class and a `dispatch-theme` storage key), keep it
  and map it: add `ms-dark` alongside your class, or adopt the shared key in
  a deliberate migration. Never run two independent theme writers against the
  same page.

## Accessibility expectations

The primitives ship with these behaviors. Consumers must not undo them.

- Focus: every interactive primitive shows a visible focus ring on
  `:focus-visible`, built from the `--ms-ring` token with a
  `--ms-background` offset. Forced-colors modes suppress box-shadow, so
  `.ms-btn`, `.ms-input`, `.ms-shell-nav-link`, and `.ms-shell-brand` also
  carry a `Highlight` outline fallback for those modes. Do not remove focus
  outlines without replacing them.
- Disabled state: buttons drop pointer events and fade. Inputs show a
  not-allowed cursor. Keep disabled controls in the DOM so screen readers
  still announce them.
- Motion: transitions change color only, over 150ms. The primitives disable
  all transitions under `prefers-reduced-motion: reduce`.
- Status colors never carry meaning alone. Always pair them with a text
  label, as the status and priority badges on the reference page do.
- Tables must use real `<table>`, `<th scope>`, and `<td>` markup. The CSS
  assumes semantic structure.
- Wide tables scroll inside an `ms-table-scroll` wrapper. Make the wrapper a
  keyboard-scrollable region: add `tabindex="0"`, `role="region"`, and an
  `aria-label` that names the table, as the reference page does. Safari does
  not focus overflow containers on its own, so the Tab stop is what lets a
  keyboard user reach off-screen columns; arrow keys then scroll the wrapper.
  Give the focused wrapper a visible focus indicator — the browser default
  ring or your own `:focus-visible` style — and keep the native table markup
  inside the wrapper.
- Icons inside buttons are decorative by default. Mark them
  `aria-hidden="true"` and give the button an `aria-label`, as the reference
  page does.

The palette is Dispatch's production palette, inherited as-is, with three
deliberate exceptions. The first is the status and priority badge colors.
Those are rendered as small text on a 12% tint of themselves, and the
original values failed WCAG AA contrast in both themes. The second is the
light-theme destructive red: its near-white foreground measured 3.60:1 at
rest and 3.22:1 on the button's 90% hover mix, below the 4.5:1 floor. The
third is the input border token: the enabled control's only unfocused
boundary measured 1.23:1 in the light theme and 1.37:1 in the dark theme,
below the 3:1 WCAG AA non-text contrast floor. Each failing token keeps
its exact hue and saturation and shifts only lightness until it clears its
floor, 4.5:1 for text and 3:1 for the input border, against its background
in its theme, hover states included. The audits, the derivations, and
regression tests that recompute every ratio from the shipped tokens live
in `tests/contrast.test.js`. Audit contrast for your own usage contexts,
especially any new small text on tinted backgrounds. Report problems as
issues. Do not retune shared tokens silently.

## Application shell

- Primitives are fluid or intrinsic-sized by design. `ms-input` fills its
  container. Buttons and badges size to their content. Tables scroll inside
  `ms-table-scroll`; see Accessibility expectations above for the keyboard
  pattern that wrapper needs.
- Page layout is standardized, not left to each consumer. `design/` ships an
  opt-in application shell: `ms-shell` stacks the page, `ms-shell-header` and
  `ms-shell-header-inner` draw the full-width header, `ms-shell-brand`,
  `ms-shell-nav`, `ms-shell-nav-link`, and `ms-shell-meta` draw the brand
  link, the navigation, and the version label, `ms-shell-actions` holds the
  right-side controls, `ms-shell-main` is the content column, and
  `ms-shell-footer` with `ms-shell-footer-inner` closes the page. Add the
  classes to your own markup; they style nothing on their own.
- The shell is fluid. No `max-width` caps the shell or the dashboard, so
  content reflows cleanly from 768px to ultrawide widths without horizontal
  scrolling. Header, main, and footer edges align on `--ms-shell-gutter`,
  which steps 16px below 640px, 24px from 640px, and 32px from 1024px. Keep
  readable limits on individual forms, dialogs, and prose inside main; let
  grids adapt and tables use the available width — scrolling inside
  `ms-table-scroll` — before they wrap.
- The header contract: full width, a bottom border on the card surface, 16px
  vertical padding, a 28px app icon, and a bold 18px product name forming one
  link to the app root, with 12px between icon and name and 24px before the
  navigation. Navigation links are muted 14px with 16px gaps. The current
  route carries `aria-current="page"` and renders with the rounded accent
  background; your router sets the attribute, so the state never lives in a
  class. A subdued 12px version label follows the navigation. Right-side
  actions — sign out, repository link, theme control — sit in that order on
  the trailing edge. Omit actions that are unavailable; never render a dead
  control.
- Collapse the navigation below the width where it would collide with the
  actions. The breakpoint depends on your label count, so it stays in your
  markup rather than in the shared CSS; the reference page collapses below
  1280px into a menu panel that also carries the version and sign-out. Wire
  the trigger with `aria-expanded` and `aria-controls`, as the reference page
  does.
- Do not stack competing layout rules on top of the shell, and do not retune
  the shell tokens per app. If a primitive or a shell class cannot adapt at
  some width, report it as a bug with a repro.

## Proposing changes

1. Open a PR against `main`. See `CONTRIBUTING.md`. CI must pass: workflow
   lint plus `scripts/validate.sh`, which checks file contracts, token and
   class closure, self-containment, and version consistency, plus the
   regression tests in `tests/` (`node --test tests/*.test.js`).
2. Changes to `design/` are contract changes. State in the PR description
   which tokens or classes change, and whether rendered output changes for
   consumers.
3. Keep the repository small: plain CSS, static assets, and docs. No build
   step, no frameworks, no new runtime dependencies, no hosted services.
4. Releases are cut by the standing `release: X.Y.Z` release-please PR.
   Merging that PR is the release decision. On release publish, CI attaches
   the tarball, the digest, and the manifest to the GitHub Release.

## Authentication

This repository ships no authentication code. The intended architecture
across Misospace applications, native OIDC with application-owned sessions,
is documented in [authentication.md](./authentication.md).
