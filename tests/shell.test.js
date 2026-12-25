"use strict";

// Regression tests for the application shell (misospace/ui#42): the active
// navigation state, the usable, uncapped width, and the shell's accessible
// name and no-dead-control rules.
//
// The shell ships as opt-in ms-* classes plus --ms-shell-* tokens. These
// behaviors must not regress silently:
//
//   1. The current route is highlighted. The treatment keys off
//      aria-current="page" (never a class), draws Courier's rounded accent
//      background, and wins over the hover color change. The reference page's
//      script is the single source of truth for the attribute: it marks the
//      current route in both the desktop nav and the collapsed panel from the
//      location hash, so selecting a different section moves the highlight and
//      no link stays marked when no fragment matches.
//   2. The shell is fluid. No shell rule may set max-width — a cap would
//      reintroduce the hard width ceiling issue #42 removes — and the
//      gutter token steps 16px -> 24px -> 32px at 640px and 1024px so
//      header, main, and footer stay aligned at every width. The nav
//      collapse breakpoint stays page-local, because it depends on the
//      app's label count.
//   3. The brand link keeps an accessible name at every width: the wordmark
//      hides below 520px and the mark alone is aria-hidden, so the name
//      lives in the link's aria-label.
//   4. No dead controls. Unavailable actions are omitted, not rendered
//      inert — the reference page has no auth, so it renders no sign-out.
//
// Hermetic: plain file reads, node:test only, no dependencies.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { cssBlock, propsOf } = require("./helpers");

const root = path.join(__dirname, "..");
const PRIMITIVES = fs.readFileSync(path.join(root, "design", "primitives.css"), "utf8");
const TOKENS = fs.readFileSync(path.join(root, "design", "tokens.css"), "utf8");
const HTML = fs.readFileSync(path.join(root, "reference", "index.html"), "utf8");

function ruleBlock(source, file, needle) {
  return cssBlock(source, file, needle, "rule");
}

test("the active nav treatment keys off aria-current with the accent colors", () => {
  const body = ruleBlock(
    PRIMITIVES,
    "primitives.css",
    '.ms-shell-nav-link[aria-current="page"]',
  );
  assert.match(
    body,
    /background-color:\s*var\(--ms-accent\);/,
    "the active link must carry the accent background",
  );
  assert.match(
    body,
    /color:\s*var\(--ms-accent-foreground\);/,
    "the active link must carry the accent foreground",
  );
  const base = ruleBlock(PRIMITIVES, "primitives.css", ".ms-shell-nav-link");
  assert.match(
    base,
    /border-radius:\s*var\(--ms-radius-sm\);/,
    "the base link rule must round the active pill",
  );
});

test("the active rule follows the hover rule so the treatment wins", () => {
  const hover = PRIMITIVES.indexOf(".ms-shell-nav-link:hover {");
  const active = PRIMITIVES.indexOf('.ms-shell-nav-link[aria-current="page"] {');
  assert.ok(hover !== -1, "the hover rule must exist");
  assert.ok(active !== -1, "the aria-current rule must exist");
  assert.ok(
    active > hover,
    "the aria-current rule must come after :hover in source order",
  );
});

test("the reference page does not hard-code the current nav link", () => {
  // The page starts at the About section, which has no nav link, so a static
  // aria-current="page" would mark "Buttons" as current from the first paint
  // — and forever when scripts are off. The page script is the single source
  // of truth: it marks the link matching the hash in both the desktop nav and
  // the collapsed panel. Pin the absence of a hard-coded mark so the static
  // markup cannot regress to a false current route.
  const marked = HTML.match(/<a\b[^>]*class="ms-shell-nav-link"[^>]*aria-current/g);
  assert.equal(marked, null, "no nav link may carry a static aria-current");
  const script = HTML.slice(HTML.lastIndexOf("<script>"));
  assert.match(
    script,
    /querySelectorAll\("\.ms-shell-nav-link"\)/,
    "the sync must cover both the desktop nav and the collapsed panel",
  );
});

test("the reference page syncs the current nav link with the location hash", () => {
  // The nav links are in-page section fragments, not separate routes. A
  // hard-coded aria-current="page" would leave "Buttons" highlighted and
  // announced as current after navigating to another section, so the page
  // script must manage the attribute at runtime: derive the current section
  // from the location hash, set aria-current="page" on the matching link in
  // both navs, clear it on the others, and re-run on hashchange. Pin the
  // mechanism so the attribute cannot regress to a fixed, never-updated
  // value. The inline page script is the last <script> block in the page.
  const script = HTML.slice(HTML.lastIndexOf("<script>"));
  assert.match(
    script,
    /hashchange/,
    "the page must re-sync the current nav link on hashchange",
  );
  assert.match(
    script,
    /location\.hash/,
    "the page must derive the current section from the location hash",
  );
  assert.match(
    script,
    /aria-current/,
    "the page script must manage aria-current on the nav links",
  );
  assert.match(
    script,
    /setAttribute\("aria-current", "page"\)/,
    "the page script must set aria-current=\"page\" on the matching link",
  );
  assert.match(
    script,
    /removeAttribute\("aria-current"\)/,
    "the page script must clear aria-current on the non-matching links",
  );
  assert.match(
    script,
    /syncCurrentNavLink\(\);/,
    "the page script must invoke the sync on load, not just define it",
  );
});

test("no shell rule caps the width or overflows with padding", () => {
  const re = /\.ms-shell[A-Za-z0-9_-]*(?:\[[^\]]*\])?(?::[a-z-]+)?[^{]*\{([^}]*)\}/g;
  let match;
  let seen = 0;
  while ((match = re.exec(PRIMITIVES)) !== null) {
    seen += 1;
    const body = match[1];
    assert.doesNotMatch(
      body,
      /max-width/,
      `a .ms-shell rule must stay fluid, got: ${match[0].slice(0, 80)}`,
    );
    // An explicit width plus padding under content-box sizing resolves to
    // width + 2x padding, which overflows the viewport — the exact failure
    // mode issue #42 removes. Any rule that does both must be border-box.
    const hasExplicitWidth = /(?:^|[\s;{])width:/.test(body);
    const hasPadding = /padding/.test(body);
    if (hasExplicitWidth && hasPadding) {
      assert.match(
        body,
        /box-sizing:\s*border-box;/,
        `width + padding needs box-sizing: border-box, got: ${match[0].slice(0, 80)}`,
      );
    }
  }
  assert.ok(seen > 0, "expected shell rules in primitives.css");
});

test("the gutter token steps 16px -> 24px -> 32px at 640px and 1024px", () => {
  const props = propsOf(TOKENS, ":root");
  assert.equal(props["shell-gutter"], "var(--ms-space-4)");
  assert.match(
    TOKENS,
    /@media \(min-width: 640px\) \{\s*:root \{\s*--ms-shell-gutter: var\(--ms-space-6\);/,
    "the 640px step must move the gutter to 24px",
  );
  assert.match(
    TOKENS,
    /@media \(min-width: 1024px\) \{\s*:root \{\s*--ms-shell-gutter: var\(--ms-space-8\);/,
    "the 1024px step must move the gutter to 32px",
  );
});

test("header, main, and footer pad on the same gutter token", () => {
  const header = ruleBlock(PRIMITIVES, "primitives.css", ".ms-shell-header-inner");
  assert.match(
    header,
    /padding:\s*var\(--ms-shell-header-block\) var\(--ms-shell-gutter\);/,
  );
  const main = ruleBlock(PRIMITIVES, "primitives.css", ".ms-shell-main");
  assert.match(main, /padding:\s*var\(--ms-space-6\) var\(--ms-shell-gutter\);/);
  assert.match(
    main,
    /box-sizing:\s*border-box;/,
    "main carries width + padding, so it must stay inside the viewport",
  );
  assert.match(main, /flex:\s*1;/, "main must fill the shell column");
  const footer = ruleBlock(PRIMITIVES, "primitives.css", ".ms-shell-footer-inner");
  assert.match(footer, /padding:\s*var\(--ms-space-3\) var\(--ms-shell-gutter\);/);
});

test("the shell metrics match the Dispatch header baseline", () => {
  const props = propsOf(TOKENS, ":root");
  assert.equal(props["shell-icon"], "1.75rem", "the app icon is 28px");
  assert.equal(props["shell-header-block"], "var(--ms-space-4)", "header padding is 16px");
  assert.equal(props["shell-brand-gap"], "var(--ms-space-3)", "icon-to-name gap is 12px");
  assert.equal(props["shell-nav-gap"], "var(--ms-space-6)", "nav gap is 24px");
  assert.equal(props["shell-link-gap"], "var(--ms-space-4)", "link gap is 16px");
});

test("the brand is one link with the icon and the product name", () => {
  const body = ruleBlock(PRIMITIVES, "primitives.css", ".ms-shell-brand");
  assert.match(body, /text-decoration:\s*none;/);
  assert.match(body, /font-weight:\s*var\(--ms-font-bold\);/);
  assert.match(body, /color:\s*var\(--ms-foreground\);/);
  assert.match(HTML, /<a href="#about" class="ms-shell-brand"/);
  assert.match(
    HTML,
    /<span class="ms-shell-brand-icon demo-brand-mark"/,
    "the brand link must carry the icon box",
  );
});

test("the brand link keeps an accessible name when the wordmark hides", () => {
  // The wordmark drops out below 520px and the mark alone is aria-hidden,
  // so the link's accessible name must not depend on the wordmark: the
  // aria-label carries it at every width.
  assert.match(HTML, /<a href="#about" class="ms-shell-brand" aria-label="Misospace UI">/);
  assert.match(
    HTML,
    /<span class="ms-shell-brand-icon demo-brand-mark" aria-hidden="true"/,
    "the mark is decorative; the name lives on the link",
  );
  const hidesWordmark = cssBlock(HTML, "reference/index.html", "@media (max-width: 520px)");
  assert.match(
    hidesWordmark,
    /\.demo-brand-name \{\s*display: none;/,
    "the 520px rule must still hide the wordmark — the aria-label covers it",
  );
});

test("the reference page renders no dead sign-out control", () => {
  // Issue #42: omit actions that are unavailable. The page ships no
  // authentication, so a sign-out control would be dead. Pin the rendered
  // control, not the prose that explains its omission.
  assert.doesNotMatch(
    HTML,
    /<(button|a)\b[^>]*>\s*Sign out/i,
    "the page must not render a sign-out control, as a button or a link",
  );
  assert.doesNotMatch(HTML, /demo-signout/, "the sign-out demo styles must stay gone");
});

test("the reference shell is fluid and carries no width cap", () => {
  assert.doesNotMatch(HTML, /max-width:\s*80rem/, "the old 80rem cap must stay gone");
  assert.doesNotMatch(HTML, /demo-main/, "the capped demo-main column must stay gone");
  assert.match(HTML, /<main class="ms-shell-main">/);
});

test("the nav collapse stays page-local below 1280px", () => {
  assert.match(
    HTML,
    /\.demo-collapse-nav \{\s*display: none;\s*\}/,
    "the page must hide the nav cluster below the collapse breakpoint",
  );
  const wide = cssBlock(HTML, "reference/index.html", "@media (min-width: 1280px)");
  assert.ok(
    /\.demo-collapse-nav \{\s*display: flex;/.test(wide),
    "the page must restore the nav at 1280px and wider",
  );
});

test("the shell focus rules keep the ring and the forced-colors fallback", () => {
  const forcedColors = cssBlock(PRIMITIVES, "primitives.css", "@media (forced-colors: active)");
  for (const selector of [".ms-shell-nav-link:focus-visible", ".ms-shell-brand:focus-visible"]) {
    const body = ruleBlock(PRIMITIVES, "primitives.css", selector);
    assert.match(body, /outline:\s*none;/, `${selector} must keep outline: none`);
    assert.match(body, /box-shadow:/, `${selector} must keep its ring`);
    assert.match(body, /var\(--ms-ring\)/, `${selector} must use the --ms-ring token`);
    assert.ok(
      forcedColors.includes(selector),
      `the forced-colors block must cover ${selector}`,
    );
  }
});

test("the shell link transition honors reduced motion", () => {
  const block = cssBlock(PRIMITIVES, "primitives.css", "@media (prefers-reduced-motion: reduce)");
  assert.ok(
    block.includes(".ms-shell-nav-link"),
    "the reduced-motion block must cover the nav link transition",
  );
});