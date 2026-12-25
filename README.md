# Misospace UI

The canonical design system for Misospace applications. Its visual identity is
Dispatch's: the same palette, typeface, and component shapes, extracted from
Dispatch's production source into framework-independent assets.

The repository ships plain CSS and one small theme script. There are no
runtime dependencies, no CDNs, no build step, and no Node.js requirement for
consumers written in Go, Python, or anything else.

## What is in here

| Path | Purpose |
| --- | --- |
| `design/tokens.css` | Design tokens: colors for both themes, typography, spacing, radii, control metrics, shell metrics, status colors. |
| `design/primitives.css` | Core primitives: button, badge, card, input, table — plus the opt-in application shell. |
| `design/theme.js` | Light/dark/system theme handling (`window.msTheme`). |
| `reference/index.html` | Static reference page showing every primitive in both themes. |
| `docs/integration.md` | The consumer contract: pinning, integrity, bundling, theming, accessibility. |
| `docs/authentication.md` | The intended authentication architecture (documented, not implemented). |
| `scripts/validate.sh` | The CI checks: contracts, token/class closure, self-containment. |

Applications keep their own component implementations. This repository owns
the shared visual language they build with.

## Look at the reference page

Open `reference/index.html` in a browser, or serve the repository root:

```sh
python3 -m http.server
# http://localhost:8000/reference/
```

The page has a Light/Dark/System theme switch and shows the light and dark
palettes side by side.

## Use it in an application

Pin a released version, download the release tarball, verify it against the
SHA-256 digest you pinned, and bundle the `design/` files at build time.
Full instructions, including a Renovate example for keeping pins current,
are in [docs/integration.md](./docs/integration.md).

## Theme behavior

The dark palette applies through the `ms-dark` class. `design/theme.js`
resolves light/dark/system, persists an explicit choice under the
`misospace-ui-theme` localStorage key, and falls back to the OS setting. Load
it synchronously in `<head>` so the theme lands before first paint.

## Authentication

Misospace applications use native OIDC with application-owned sessions. This
repository ships no authentication code by design. See
[docs/authentication.md](./docs/authentication.md).

## Contributing and releasing

Run `bash scripts/validate.sh` before opening a PR. See
[CONTRIBUTING.md](./CONTRIBUTING.md). Releases are cut by the standing
release-please PR; merging that PR is the release decision.

## License

AGPL-3.0-only. See [LICENSE](./LICENSE).
