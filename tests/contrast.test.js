"use strict";

// Regression test for the shared status/priority badge colors, the
// destructive control colors, the enabled input border, and the muted
// foreground text pairings (misospace/ui).
//
// Badges render each status/priority token as saturated text on a 12% tint of
// itself over the active theme background (see reference/index.html and
// docs/integration.md). Badge text is 12px semibold, which WCAG classifies as
// normal text: it needs a contrast ratio of at least 4.5:1 against that
// background in BOTH themes.
//
// The enabled input border is a UI component boundary: WCAG AA non-text
// contrast (SC 1.4.11) asks for at least 3:1 against the adjacent color in
// BOTH themes.
//
// This test reads design/tokens.css as shipped and recomputes the ratios with
// the WCAG formula, so a future token retune that drops below AA fails CI.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  cssBlock: block,
  hslToRgb,
  contrastRatio,
  propsOf,
} = require("./helpers");

const CSS = fs.readFileSync(path.join(__dirname, "..", "design", "tokens.css"), "utf8");
const AA_NORMAL_TEXT = 4.5;
const AA_NON_TEXT = 3;
const TINT_ALPHA = 0.12;
const HOVER_ALPHA = 0.9; // .ms-btn-destructive:hover mixes 90% destructive

function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `expected a 6-digit hex color, got ${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toRgb(value) {
  return value.startsWith("#") ? hexToRgb(value) : hslToRgb(value);
}

// color-mix(in srgb, color X%, transparent) over an opaque backdrop composites
// as a plain per-channel blend of sRGB values.
function blendOver(color, backdrop, alpha) {
  return color.map((c, i) => Math.round(c * alpha + backdrop[i] * (1 - alpha)));
}

// The status tints mix at 12%.
function tintOver(color, backdrop) {
  return blendOver(color, backdrop, TINT_ALPHA);
}

const lightProps = propsOf(CSS, ":root");
const darkProps = propsOf(CSS, ".ms-dark");

const statusTokenNames = Object.keys(lightProps)
  .filter((name) => name.startsWith("status-") || name.startsWith("priority-"))
  .sort();

test("tokens.css defines the full status/priority set", () => {
  assert.deepEqual(statusTokenNames, [
    "priority-p0",
    "priority-p1",
    "priority-p2",
    "priority-p3",
    "status-backlog",
    "status-blocked",
    "status-done",
    "status-in-progress",
    "status-in-review",
    "status-ready",
  ]);
});

for (const name of statusTokenNames) {
  test(`${name} badge text meets WCAG AA in both themes`, () => {
    const lightText = toRgb(lightProps[name]);
    const darkText = toRgb(darkProps[name] || lightProps[name]);
    const lightBackdrop = tintOver(lightText, toRgb(lightProps["background"]));
    const darkBackdrop = tintOver(darkText, toRgb(darkProps["background"]));

    const lightRatio = contrastRatio(lightText, lightBackdrop);
    const darkRatio = contrastRatio(darkText, darkBackdrop);

    assert.ok(
      lightRatio >= AA_NORMAL_TEXT,
      `${name}: light theme ratio ${lightRatio.toFixed(2)} is below ${AA_NORMAL_TEXT}:1`,
    );
    assert.ok(
      darkRatio >= AA_NORMAL_TEXT,
      `${name}: dark theme ratio ${darkRatio.toFixed(2)} is below ${AA_NORMAL_TEXT}:1`,
    );
  });
}

// Destructive controls: .ms-btn-destructive and .ms-badge-destructive both
// render --ms-destructive-foreground on --ms-destructive
// (design/primitives.css), so the token pair is the surface under test. The
// button's hover state paints color-mix(in srgb, var(--ms-destructive) 90%,
// transparent) over the theme background, which lightens the surface in the
// light theme and is the binding case. Both states must clear 4.5:1 in both
// themes.

for (const theme of ["light", "dark"]) {
  const props = theme === "light" ? lightProps : darkProps;
  const fg = toRgb(props["destructive-foreground"]);
  const bg = toRgb(props["destructive"]);
  const pageBg = toRgb(props["background"]);

  test(`destructive ${theme} theme text meets WCAG AA at rest`, () => {
    const ratio = contrastRatio(fg, bg);
    assert.ok(
      ratio >= AA_NORMAL_TEXT,
      `destructive: ${theme} theme rest ratio ${ratio.toFixed(2)} is below ${AA_NORMAL_TEXT}:1`,
    );
  });

  test(`destructive ${theme} theme button hover meets WCAG AA over the page background`, () => {
    const hoverBg = blendOver(bg, pageBg, HOVER_ALPHA);
    const ratio = contrastRatio(fg, hoverBg);
    assert.ok(
      ratio >= AA_NORMAL_TEXT,
      `destructive: ${theme} theme hover ratio ${ratio.toFixed(2)} is below ${AA_NORMAL_TEXT}:1`,
    );
  });
}

// The checks above assume the shipped rendering: the button's hover mixes
// --ms-destructive at HOVER_ALPHA, and both the button and the badge paint
// --ms-destructive-foreground on --ms-destructive. Guard those assumptions
// so a primitives change cannot silently desync the ratios from what
// consumers render.
const PRIMITIVES = fs.readFileSync(
  path.join(__dirname, "..", "design", "primitives.css"),
  "utf8",
);

test("destructive checks stay in sync with primitives.css", () => {
  assert.ok(
    PRIMITIVES.includes(
      `color-mix(in srgb, var(--ms-destructive) ${Math.round(HOVER_ALPHA * 100)}%, transparent)`,
    ),
    "primitives.css no longer mixes --ms-destructive at HOVER_ALPHA; update the hover model here",
  );
  for (const selector of [".ms-btn-destructive", ".ms-badge-destructive"]) {
    const body = block(PRIMITIVES, "primitives.css", selector);
    assert.ok(
      body.includes("background-color: var(--ms-destructive);"),
      `${selector} no longer paints --ms-destructive`,
    );
    assert.ok(
      body.includes("color: var(--ms-destructive-foreground);"),
      `${selector} no longer paints --ms-destructive-foreground`,
    );
  }
});

// Enabled control boundaries: .ms-input paints a 1px border of
// --ms-input on --ms-background (design/primitives.css), and that border
// is the control's only visual boundary while unfocused. WCAG AA non-text
// contrast (SC 1.4.11) asks for 3:1 against the adjacent color. Both
// themes must clear 3:1 on the default background. .ms-btn-outline paints
// the same token pair over the same background, so it carries the same
// guarantee; the sync check below guards both rules.

for (const theme of ["light", "dark"]) {
  const props = theme === "light" ? lightProps : darkProps;
  const border = toRgb(props["input"]);
  const bg = toRgb(props["background"]);

  test(`input border ${theme} theme meets WCAG AA non-text contrast`, () => {
    const ratio = contrastRatio(border, bg);
    assert.ok(
      ratio >= AA_NON_TEXT,
      `input border: ${theme} theme ratio ${ratio.toFixed(2)} is below ${AA_NON_TEXT}:1`,
    );
  });
}

test("input border checks stay in sync with primitives.css", () => {
  const input = block(PRIMITIVES, "primitives.css", ".ms-input");
  assert.ok(
    input.includes("border: 1px solid var(--ms-input);"),
    ".ms-input no longer paints a 1px border of --ms-input",
  );
  assert.ok(
    input.includes("background-color: var(--ms-background);"),
    ".ms-input no longer paints --ms-background",
  );
  const outline = block(PRIMITIVES, "primitives.css", ".ms-btn-outline");
  assert.ok(
    outline.includes("border-color: var(--ms-input);"),
    ".ms-btn-outline no longer paints --ms-input; the shared-boundary note is stale",
  );
});

// Muted foreground text: .ms-input::placeholder paints --ms-muted-foreground
// on the input's --ms-background, .ms-table th paints it on the page
// background, and the shell's .ms-shell-nav-link, .ms-shell-meta, and
// .ms-shell-footer-inner paint it on --ms-card (the header and footer paint
// that token; design/primitives.css). All of these are normal text, so each
// pairing must clear 4.5:1 in both themes. The nav link's hover and active
// states switch to --ms-foreground and --ms-accent-foreground, so the base
// rule is the pairing under test.

for (const theme of ["light", "dark"]) {
  const props = theme === "light" ? lightProps : darkProps;
  const fg = toRgb(props["muted-foreground"]);

  for (const bgName of ["background", "card"]) {
    test(`muted foreground ${theme} theme text on --ms-${bgName} meets WCAG AA`, () => {
      const ratio = contrastRatio(fg, toRgb(props[bgName]));
      assert.ok(
        ratio >= AA_NORMAL_TEXT,
        `muted foreground: ${theme} theme on ${bgName} ratio ${ratio.toFixed(2)} is below ${AA_NORMAL_TEXT}:1`,
      );
    });
  }
}

test("muted foreground checks stay in sync with primitives.css", () => {
  const placeholder = block(PRIMITIVES, "primitives.css", ".ms-input::placeholder");
  assert.ok(
    placeholder.includes("color: var(--ms-muted-foreground);"),
    ".ms-input::placeholder no longer paints --ms-muted-foreground",
  );
  const input = block(PRIMITIVES, "primitives.css", ".ms-input");
  assert.ok(
    input.includes("background-color: var(--ms-background);"),
    ".ms-input no longer paints --ms-background; the placeholder pairing note is stale",
  );
  for (const selector of [
    ".ms-table th",
    ".ms-shell-nav-link",
    ".ms-shell-meta",
    ".ms-shell-footer-inner",
  ]) {
    const body = block(PRIMITIVES, "primitives.css", selector);
    assert.ok(
      body.includes("color: var(--ms-muted-foreground);"),
      `${selector} no longer paints --ms-muted-foreground; the shared pairing note is stale`,
    );
  }
  for (const selector of [".ms-shell-header", ".ms-shell-footer"]) {
    const body = block(PRIMITIVES, "primitives.css", selector);
    assert.ok(
      body.includes("background-color: var(--ms-card);"),
      `${selector} no longer paints --ms-card; the shell pairing note is stale`,
    );
  }
});
