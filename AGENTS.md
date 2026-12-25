# AGENTS.md

## Identity and scope

Default agent for `misospace/ui`. This repository is the shared Misospace
design system: plain-CSS tokens, primitives, and a dependency-free theme
script extracted from Dispatch's production visual identity.

It ships design assets and documentation only. There is no application code,
no framework, no build step, no authentication, and no hosted service here.
Consumers (Dispatch, Courier, miso-gallery, pr-reviewer-action, and future
apps) keep their own component implementations. They build with this
repository's visual language. The consumer contract lives in
`docs/integration.md`.

## Repository layout

```text
design/tokens.css       --ms-* tokens: light + dark palettes, type, spacing,
                         radii, control metrics, shell metrics,
                         status/priority colors
design/primitives.css   ms-* classes: button, badge, card, input, table,
                         application shell
design/theme.js         window.msTheme: light/dark/system, no dependencies
reference/index.html    static demo page, both themes, page-local demo code
reference/evidence/     generated light/dark screenshots + report.json
                         (issue #42 visual evidence, regenerate with the
                         script below; not part of the shipped assets)
docs/                   integration contract, authentication intent
scripts/validate.sh     the CI checks (also runnable locally)
scripts/visual-evidence.js  reproducible browser evidence generator; needs a
                         headless Chrome/Chromium binary, not part of CI
scripts/release-assets.sh  the release publish guard: never replaces a
                         published asset
tests/                  regression tests: theme contract, WCAG AA contrast
.github/                labels, issue template, CI and release workflows
```

## Design contracts

Read these before editing anything under `design/`.

- Namespacing. Every shipped class starts with `ms-`. Every custom property
  starts with `--ms-`. The dark palette applies through the `ms-dark` class.
  The theme storage key is `misospace-ui-theme`. Never add an unnamespaced
  global selector. `tokens.css` and `primitives.css` must contain no element
  selectors and no global resets.
- Self-containment. `design/` must not reference external resources: no
  `@import`, no `url()`, no CDN links, no network fonts, no runtime fetches.
  `scripts/validate.sh` enforces this. Fonts are the one exception by
  omission: the stack names Inter first, but Inter itself is never shipped.
- No frameworks. No Tailwind, React, Vue, or any other frontend dependency
  enters this repository. Assets ship as-is, with no build step.
- Provenance of values. Token values mirror misospace/dispatch: the color
  palettes from `src/app/globals.css`, the status colors from `LABEL_COLORS`
  in `src/types/index.ts`, component shapes from `src/components/ui/`. Do
  not invent new values. If Dispatch changes its palette, sync this
  repository in a separate, deliberate change. The one sanctioned exception
  is accessibility: status and priority tokens may shift lightness — hue
  and saturation stay Dispatch's — when a Dispatch value fails WCAG AA on
  its tint. `tests/contrast.test.js` pins the 4.5:1 floor, so a retune
  moves a value only as far as accessibility requires. All other tokens
  keep Dispatch's exact values.
- The `design/` surface is the public API: token names, class names, and the
  `msTheme` methods. Additions are minor releases. Renames, removals, or
  value changes that alter rendered output are BREAKING changes and must say
  so in the commit message.
- The reference page demonstrates usage. Its `demo-*` styles and inline
  scripts are page-local and are not part of the shipped system. Do not move
  demo code into `design/` without a contract reason.

## Key commands

```bash
bash scripts/validate.sh    # CI-equivalent checks (also: mise run check)
node --test tests/*.test.js  # regression tests (validate.sh runs these too)
open reference/index.html   # visual check in a browser
```

There is no bootstrap and no dependency install. The regression tests use
Node's built-in test runner, so they need a Node binary but no packages. The
validation script plus a browser look at the reference page is the full loop.

## Versioning and release

- `version.txt` is the version source. The `simple` release-please strategy
  keeps it and `.release-please-manifest.json` in sync; never hand-edit one
  without the other.
- Releases are cut by the standing `release: X.Y.Z` PR. Merging that PR is
  the release decision. Nothing merges on its own.
- On release publish, `.github/workflows/release.yaml` attaches
  `misospace-ui-<version>.tar.gz`, its `.sha256` digest, and a per-file
  manifest to the GitHub Release. Assets are immutable per tag. Never
  re-point or delete a released tag.
- The publish step runs `scripts/release-assets.sh`. That script never
  replaces an asset that the release already carries. It publishes a missing
  asset only when the rebuilt artifact and the published artifact agree. If
  they disagree, the run fails and the published asset stays as it is.

## Filing issues for the autonomous loop

Issues here can be picked up by an autonomous coding loop (dispatch, Courier,
or foreman). Two parts of the issue body feed deterministic reviewer rails.
Agents filing issues in this repository must include both.

1. State the ask in one imperative sentence. The reviewer quotes it verbatim
   to prove it read the issue. If it can only paraphrase, its GO is demoted
   to NO-GO unless the file rail vouches.
2. Name the concrete file paths the change is expected to touch, in backticks
   if you like. The scope-overlap rail vouches for a diff that touches a
   named file.

Name only paths you are confident about. An issue that names files the diff
does not touch reads as scope drift and gets the change rejected. When
unsure, name none rather than guess. The issue template
(`.github/ISSUE_TEMPLATE/agent-task.yml`) collects both fields.
