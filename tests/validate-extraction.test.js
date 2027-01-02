"use strict";

// Regression tests for checks 6-8 in scripts/validate.sh (misospace/ui#52):
// token closure, class closure, and asset wiring must fail the gate on
// markup they cannot extract — a var() split across lines, an escaped or
// empty token name, a class attribute that is single-quoted or split across
// lines, an asset path that only lives inside an HTML comment — instead of
// silently skipping it. Each case runs the real scripts/validate.sh against
// a temporary copy of the repository with one mutation, so the tests exercise
// the actual CI gate rather than a reimplementation of the checks.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 11); MS_UI_NAMESPACING_FIXTURE
// tells the copy's namespacing, fallback, and extraction tests to stand down
// so they do not spawn validate.sh again.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeRepoCopy, runValidate } = require("./helpers");

// True inside a fixture copy: its validate.sh is running this suite, and
// spawning validate.sh from here would recurse. The real suite never sets it.
const IN_FIXTURE = Boolean(process.env.MS_UI_NAMESPACING_FIXTURE);
const t = IN_FIXTURE ? test.skip : test;

const PAGE = "reference/index.html";

function readPage(root) {
  return fs.readFileSync(path.join(root, PAGE), "utf8");
}

function writePage(root, html) {
  fs.writeFileSync(path.join(root, PAGE), html);
}

// Mutate the copy's file and assert the mutation actually applied, so a test
// cannot pass by editing nothing.
function mutate(root, rel, from, to) {
  const file = path.join(root, rel);
  const before = fs.readFileSync(file, "utf8");
  const after = before.replace(from, to);
  assert.notEqual(after, before, `${rel}: mutation did not apply`);
  fs.writeFileSync(file, after);
}

t("fails when design CSS references an undefined token through a multi-line var()", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: var(\n    --ms-no-such-token\n  );\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/primitives\.css:\d+\)/);
});

t("fails when the reference page references an undefined token through a multi-line var()", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Split an existing token reference across lines and point it at an
  // undefined token: a line-based extraction cannot see the reference.
  mutate(root, PAGE, "var(--ms-border)", "var(\n        --ms-no-such-token\n      )");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(reference\/index\.html:\d+\)/);
});

t("fails explicitly when a var() name cannot be extracted", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A CSS-escaped name: the scan reports it instead of skipping the use.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: var(--\\6d s-no-such-token);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: the token check cannot extract these var\(\) references:/);
  assert.match(
    output,
    /design\/primitives\.css:\d+ a custom-property name written with a CSS escape cannot be extracted/
  );
});

t("fails when an undefined ms-* class is used through a single-quoted class attribute", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, "$1\n    <span class='ms-no-such-class'></span>");
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("fails when an undefined ms-* class is used through a class attribute split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The class value carries a newline: a line-based extraction sees neither
  // token, the scan sees both.
  mutate(
    root,
    PAGE,
    /(<body[^>]*class=")([^"]*)(")/,
    (_m, open, val, close) =>
      open + val + " ms-no-such-class\n      ms-another-missing" + close
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
  assert.match(output, /ms-another-missing \(reference\/index\.html:\d+\)/);
});

t("fails explicitly when the page carries markup the scan cannot read", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An element that is never closed: the scan reports it instead of giving
  // up on the rest of the page. No class on it, so only the PAGE_UNREC
  // branch fires.
  fs.appendFileSync(path.join(root, PAGE), '\n<div data-extraction-test="1"');
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(output, /reference\/index\.html:\d+ <div element is never closed/);
});

t("fails when an asset path appears only inside an HTML comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  const html = readPage(root);
  // Drop the real load tags. The page header comment still names the assets,
  // which a substring search counts as loading them.
  let mutated = html
    .replace(/\n\s*<link[^>]*design\/tokens\.css[^>]*>/, "")
    .replace(/\n\s*<link[^>]*design\/primitives\.css[^>]*>/, "")
    .replace(/\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/, "");
  assert.notEqual(mutated, html, "asset load tags not found");
  assert.match(mutated, /design\/tokens\.css/, "the comment must still name the asset");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when an undefined token is used through a var() function name written with a CSS escape", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // v\61r( decodes to var( in the browser, so the undefined use is real; the
  // scan decodes the function name instead of only matching the literal "var(".
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: v\\61r(--ms-no-such-token);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/primitives\.css:\d+\)/);
});

t("fails when an undefined token is used through an uppercase VAR()", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // CSS function names are ASCII case-insensitive (web-platform-tests
  // variable-reference-20 is a match test), so VAR( is a var() call.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: VAR(--ms-no-such-token);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/primitives\.css:\d+\)/);
});

t("passes when an escaped or uppercase var() names a defined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The decoder must not raise a false verdict on legitimate escaped or
  // uppercase spellings of a defined token.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: v\\61r(--ms-primary);\n}\n" +
      ".ms-extraction-test-upper {\n  color: VAR(--ms-primary);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails explicitly when a class attribute carries an ampersand", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // &#109;s-no-such-class is ms-no-such-class to the browser, but the scan
  // reads the raw value and does not decode character references, so it
  // reports the ampersand instead of silently passing it.
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    "$1\n    <span class='&#109;s-no-such-class'></span>"
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(
    output,
    /reference\/index\.html:\d+ a class attribute value carries an ampersand the scan cannot interpret/
  );
});

t("fails explicitly when a style attribute carries an ampersand", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // v&#97;r( is var( to the browser after HTML decoding; the scan reports the
  // ampersand instead of guessing which CSS the browser parses.
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <span style="color: v&#97;r(--ms-primary)"></span>'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(
    output,
    /reference\/index\.html:\d+ a style attribute value carries an ampersand the scan cannot interpret/
  );
});

t("does not read var( inside a dimension token like 9var() as a var() call", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // 9var is a dimension token (number + ident unit), not a var() function
  // call (CSS Syntax 3 4.3.3), so the undefined name is not a real use and
  // the gate must not raise a false TOKEN_MISSING. This pins the identifier
  // boundary check: a digit cannot start an identifier, so the scan does not
  // land on the var( inside 9var(.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: 9var(--ms-no-such-token);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an asset href contains the path but does not resolve to the asset", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // ../design/tokens.css.missing carries the expected path as a substring but
  // is not the shipped stylesheet, so it must not count as loading it.
  mutate(root, PAGE, 'href="../design/tokens.css"', 'href="../design/tokens.css.missing"');
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a stylesheet link does not carry rel=stylesheet", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A <link> without rel="stylesheet" does not apply the CSS, so the href
  // alone must not count as loading the asset.
  mutate(
    root,
    PAGE,
    '<link rel="stylesheet" href="../design/primitives.css" />',
    '<link href="../design/primitives.css" />'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/primitives\.css/);
});

t("fails when the theme.js script is a data block", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // type="application/json" is a data block: the browser does not process the
  // script and never fetches its src, so the theme behavior never loads even
  // though the tag names the asset. (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script type="application/json" src="../design/theme.js"></script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/theme\.js/);
});

t("fails when the theme.js script is nomodule", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // nomodule runs the script only in user agents without module support; the
  // reference environment supports modules, so the script never executes and
  // the theme behavior never loads. Same class as the data block: an attribute
  // that prevents execution. (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script nomodule src="../design/theme.js"></script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/theme\.js/);
});

t("fails when the tokens link tag name carries a suffix", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The tokenizer reads a tag name to the first whitespace, "/", or ">", so
  // <link.foo> is one tag named "link.foo" — an unknown element, not a
  // <link>. The browser loads no stylesheet from it, so its href must not
  // count toward check 8. (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<link rel="stylesheet" href="../design/tokens.css" />',
    '<link.foo rel="stylesheet" href="../design/tokens.css" />'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when the theme.js script tag name carries a suffix", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same class as the link case: <script.foo> is an unknown element, not a
  // <script>, so the browser never fetches or runs the src. Its content is
  // markup, not raw text, which the full-name read also gets right.
  // (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script.foo src="../design/theme.js"></script.foo>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/theme\.js/);
});

t("fails when a quote in a tag name hides a comment with a fake asset tag", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The tokenizer's tag name state appends quotes to the name, so
  // <script"foo"> is one unknown element, not a <script>: its content is
  // markup, not raw text, and a <!-- --> inside it is a real comment the
  // browser ignores. The pre-pass and the walker must read the same full
  // name: stop the name at the quote and the pre-pass switches into raw-text
  // mode and leaves the comment unstripped, while the walker — reading the
  // full name, so it treats the content as markup — walks the fake <link>
  // inside it as a real tag and counts an asset the browser never loads.
  // (misospace/ui#53 review finding, tag-name class.)
  mutate(root, PAGE, '<link rel="stylesheet" href="../design/tokens.css" />', "");
  mutate(
    root,
    PAGE,
    "  </head>",
    '    <script"foo"><!-- <link rel="stylesheet" href="../design/tokens.css"> --></script.foo>\n  </head>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when an inline script assigns an undefined token through var()", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The browser runs the inline script and resolves var() in its strings the
  // way it resolves a design .js file's: an undefined use is real, and check
  // 6 must see it instead of skipping script content.
  // (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script src="../design/theme.js"></script>\n' +
      '    <script>document.body.style.color = "var(--ms-no-such-token)";</script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(reference\/index\.html:\d+\)/);
});

t("passes when an inline script uses a defined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The scan must not raise a false verdict on a defined token the page
  // script applies: the use resolves and the gate stays green.
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script src="../design/theme.js"></script>\n' +
      '    <script>document.body.style.color = "var(--ms-border)";</script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a data block carries text that looks like a token use", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // type="application/json" is a data block: the browser never processes the
  // script, so its text is data, not code — a var() inside it is not a use
  // the page makes, the same reason its src never loads in check 8.
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script src="../design/theme.js"></script>\n' +
      '    <script type="application/json">{"c":"var(--ms-no-such-token)"}</script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("does not scan the content of a script that carries a src attribute", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The spec fetches a src script from the URL instead of using the element's
  // child text as the script content, so the browser never runs the inline
  // text: a var() inside it is not a use the page makes. The fetched file is
  // scanned as a discovered design .js file instead.
  // (misospace/ui#53 review note.)
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script src="../design/theme.js">document.title = "var(--ms-no-such-token)";</script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a stylesheet is linked behind media that never applies", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // media="not all" matches no environment, so the browser never applies the
  // stylesheet and the page never gets its styles, even though the tag names
  // the asset. (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    'href="../design/tokens.css" />',
    'href="../design/tokens.css" media="not all" />'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when the tokens stylesheet link is disabled", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A <link> with a disabled attribute is not applied by the browser,
  // so it carries no asset even though href and rel match. The check
  // must fail closed on it, the same way a media that never applies
  // does. (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<link rel="stylesheet" href="../design/tokens.css" />',
    '<link rel="stylesheet" href="../design/tokens.css" disabled />'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when an undefined class follows a quote in an unquoted attribute value", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A quote inside an unquoted attribute value is a literal character:
  // the tag ends at the next >, and the span after it is real markup.
  // A tag collector that treats every quote as opening a quoted value
  // swallows the span and the gate passes silently. (misospace/ui#53
  // review finding.)
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <div data-x=foo"bar> <span class=\'ms-no-such-class\'></span> "</div>'
  );
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("fails when the page uses a class defined only in a stylesheet linked behind media that never applies", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The media="not all" link does not apply, so extra.css is not loaded: the
  // class it defines has no styles on the page and fails as unloaded, the same
  // way a class defined only in a file the page never links does.
  fs.writeFileSync(
    path.join(root, "design/extra.css"),
    ".ms-extraction-extra {\n  color: #0f172a;\n}\n"
  );
  const html = readPage(root);
  const mutated = html
    .replace(
      /(<link[^>]*design\/primitives\.css[^>]*>)/,
      '$1\n    <link rel="stylesheet" href="../design/extra.css" media="not all">'
    )
    .replace(/(<body[^>]*>)/, '$1\n    <span class="ms-extraction-extra"></span>');
  assert.notEqual(mutated, html, "anchors not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: ms-\* classes used in the reference page are defined only in design CSS the page does not load:/
  );
  assert.match(
    output,
    /ms-extraction-extra \(reference\/index\.html:\d+\) defined in design\/extra\.css/
  );
});

t("passes when the theme.js script declares a JavaScript MIME type with parameters", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // text/javascript is a classic script and the MIME parameters are stripped
  // before the essence match, so the theme loads and the gate stays green —
  // the fix must not raise a false verdict on a real executable script type.
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script type="text/javascript; charset=utf-8" src="../design/theme.js"></script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when the theme.js script is a module", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // type="module" is a JavaScript module script: it executes and fetches its
  // src, so the theme loads and the gate stays green.
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script type="module" src="../design/theme.js"></script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a stylesheet is linked with media=all", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // media="all" (any case) applies in every environment, so the styles load
  // and the gate stays green — the fix must not raise a false verdict on a
  // stylesheet that does apply.
  const html = readPage(root);
  const mutated = html
    .replace(
      'href="../design/tokens.css" />',
      'href="../design/tokens.css" media="all" />'
    )
    .replace(
      'href="../design/primitives.css" />',
      'href="../design/primitives.css" media="ALL" />'
    );
  assert.notEqual(mutated, html, "asset links not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when the theme.js script type is the empty string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // type="" is a classic script (HTML Standard 4.12.1), so the theme loads and
  // the gate stays green — the empty-string branch must not be a false verdict.
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script type="" src="../design/theme.js"></script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when the theme.js script type carries surrounding whitespace", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A MIME type is parsed with its surrounding HTTP whitespace stripped, so
  // type=" text/javascript " is text/javascript: a classic script. The scan
  // trims the value before the essence match; this pins that trim.
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script type=" text/javascript " src="../design/theme.js"></script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a stylesheet media value carries surrounding whitespace", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // media=" all " is media="all" once the value is trimmed: the stylesheet
  // applies and the gate stays green. This pins the media trim.
  const html = readPage(root);
  const mutated = html.replace(
    'href="../design/tokens.css" />',
    'href="../design/tokens.css" media=" all " />'
  );
  assert.notEqual(mutated, html, "tokens link not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined class follows a <!-- inside an attribute value", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // "<!--" inside title="..." is attribute text to the browser, but a
  // comment-open to a pre-pass that is not tag-aware: it eats everything up
  // to the next "-->", the undefined span below included, and check 7 passes
  // silently. The tag-aware pre-pass keeps the span, so the class is seen.
  // (misospace/ui#53 review finding.)
  const html = readPage(root);
  const snippet =
    '\n    <span title="<!--"></span>\n' +
    '    <span class="ms-no-such-class"></span>\n' +
    '    <!-- real --><span title="<!--"></span>\n';
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//
  );
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("fails when an undefined token follows a /* inside a CSS string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // content: "/*" is a string, not a comment opener. A stripper that is not
  // string-aware reads the /* as a comment and swallows the var() below up to
  // the */ in the next string, hiding the undefined token. (misospace/ui#53
  // review finding.)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "/*";\n  color: var(--ms-no-such-token);\n  content: "*/";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/primitives\.css:\d+\)/);
});

t("fails when a fake asset tag in script text rides a </scriptx> prefix", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  const html = readPage(root);
  // Drop the real load tags. The page then carries a script whose text holds
  // </scriptx> — not a close tag, the browser keeps the element open — plus
  // fake asset tags. A scanner that ends raw text at the </script prefix reads
  // the fake tags as markup and counts them; the boundary-aware scanner keeps
  // them as script text, so check 8 fails. (misospace/ui#53 review finding.)
  let mutated = html
    .replace(/\n\s*<link[^>]*design\/tokens\.css[^>]*>/, "")
    .replace(/\n\s*<link[^>]*design\/primitives\.css[^>]*>/, "")
    .replace(/\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/, "");
  assert.notEqual(mutated, html, "asset load tags not found");
  const fake =
    '\n    <script>\n' +
    '      var t = "</scriptx>";\n' +
    '      fake <link rel="stylesheet" href="../design/tokens.css"> ' +
    '<link rel="stylesheet" href="../design/primitives.css"> ' +
    '<script src="../design/theme.js">\n' +
    "    </script>\n";
  mutated = mutated.replace(/(<body[^>]*>)/, "$1" + fake);
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when an undefined token is referenced through a var() argument written with a CSS escape", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // \2d\2d decodes to -- in the browser, so var(\2d\2d ms-no-such-token)
  // references an undefined token. The scan cannot extract an escaped
  // argument, so it reports the reference instead of silently skipping it.
  // (misospace/ui#53 review finding.)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: var(\\2d\\2d ms-no-such-token);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: the token check cannot extract these var\(\) references:/);
  assert.match(
    output,
    /design\/primitives\.css:\d+ a custom-property name written with a CSS escape cannot be extracted/
  );
});

t("fails when an undefined class follows a <!-- inside script text", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // "<!--" inside a <script> is script text to the browser, not a comment.
  // A pre-pass that is not raw-text-aware reads it as a comment open and eats
  // the markup up to the next "-->", the undefined span below included, and
  // check 7 passes silently. The raw-text-aware pre-pass keeps the span, so
  // the class is seen. (misospace/ui#53 review finding.)
  const html = readPage(root);
  const snippet =
    '\n    <script>var t = "<!--";</script>\n' +
    '    <span class="ms-no-such-class"></span>\n';
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//
  );
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("fails when an undefined token hides between CDO and CDC inside a style element", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // <!-- and --> inside a <style> element are CDO/CDC tokens: the CSS parser
  // ignores them at the top level and keeps the rules between them, so the
  // undefined var() below is a real use. A pre-pass that reads them as an
  // HTML comment eats the rule before check 6 scans it. (misospace/ui#53
  // review finding.)
  const html = readPage(root);
  const snippet =
    '\n    <style><!-- .demo-extraction { color: var(--ms-no-such-token) } --></style>\n';
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(reference\/index\.html:\d+\)/);
});

t("passes when CDO and CDC inside a style element wrap a defined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The CDO/CDC fix must not raise a false verdict: a defined token between
  // the delimiters is a real use that resolves, so the gate stays green.
  const html = readPage(root);
  const snippet =
    '\n    <style><!-- .demo-extraction { color: var(--ms-primary) } --></style>\n';
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an asset tag sits inside a template", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Template content is inert: the parser files it into a DocumentFragment
  // and its link and script tags neither load nor run. Dropping the real
  // load tags and placing equivalents inside a template must not satisfy
  // check 8. (misospace/ui#53 review finding.)
  const html = readPage(root);
  let mutated = html
    .replace(/\n\s*<link[^>]*design\/tokens\.css[^>]*>/, "")
    .replace(/\n\s*<link[^>]*design\/primitives\.css[^>]*>/, "")
    .replace(/\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/, "");
  assert.notEqual(mutated, html, "asset load tags not found");
  const tpl =
    '\n    <template>\n' +
    '      <link rel="stylesheet" href="../design/tokens.css">\n' +
    '      <link rel="stylesheet" href="../design/primitives.css">\n' +
    '      <script src="../design/theme.js"></script>\n' +
    "    </template>\n";
  mutated = mutated.replace(/(<body[^>]*>)/, "$1" + tpl);
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when asset tags sit inside a nested template", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Depth tracking, not a single flag: a template nested in a template is
  // still inert, so its asset tags must not count either.
  const html = readPage(root);
  let mutated = html
    .replace(/\n\s*<link[^>]*design\/tokens\.css[^>]*>/, "")
    .replace(/\n\s*<link[^>]*design\/primitives\.css[^>]*>/, "")
    .replace(/\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/, "");
  assert.notEqual(mutated, html, "asset load tags not found");
  const tpl =
    '\n    <template>\n      <template>\n' +
    '        <link rel="stylesheet" href="../design/tokens.css">\n' +
    "      </template>\n" +
    "    </template>\n";
  mutated = mutated.replace(/(<body[^>]*>)/, "$1" + tpl);
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a template element is never closed", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An unclosed template leaves the rest of the document inert, and the
  // scan cannot know where the author meant it to end: report it instead
  // of guessing. The real asset tags live in <head>, before the template,
  // so only the PAGE_UNREC branch fires.
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, "$1\n    <template>\n");
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(output, /reference\/index\.html:\d+ <template element is never closed/);
});

t("fails when a theme.js script tag hides inside an unfinished end tag", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // </template<script src=...> is one end tag to the browser: the end-tag
  // name runs past the "<" to the first whitespace, so it names no element
  // and is ignored — the script never loads. A scanner that reads the tag
  // inside it as markup counts the asset.
  const html = readPage(root);
  let mutated = html.replace(
    /\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/,
    ""
  );
  assert.notEqual(mutated, html, "theme.js script tag not found");
  const snippet = '\n    </template<script src="../design/theme.js">\n';
  mutated = mutated.replace(/(<body[^>]*>)/, "$1" + snippet);
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/theme\.js/);
});

t("fails when a stray quote in an end tag would swallow the markup after it", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // </div foo=bar"baz> is one end tag to the browser: inside an unquoted
  // attribute value the " is just a character, and the tag ends at the
  // first >. A finish scan that reads any " as opening a quoted value
  // desyncs, swallows the span below, and check 7 passes silently.
  const html = readPage(root);
  const snippet =
    '\n    </div foo=bar"baz> " <span class="ms-no-such-class"></span>\n';
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//
  );
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("passes when a closed template carries inert markup and the real assets load", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A well-formed, closed <template> must not disturb the gate: its
  // content is inert, the real asset tags are outside it, and a defined
  // class used inside it still resolves.
  const html = readPage(root);
  const snippet =
    '\n    <template><span class="ms-badge"></span></template>\n';
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a stray </template> appears with no template open", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An end tag for an element that was never open is ignored by the
  // browser; the scan must not raise a verdict or mis-track depth.
  const html = readPage(root);
  const snippet = "\n    </template>\n";
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an end tag with a stray = before any attribute name swallows markup", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // </div ="a> is one end tag to the browser: "=" with no attribute name
  // before it is a parse error that starts a name, so the " is a name
  // character and the tag closes at the first >. A state machine that
  // opens a quoted value on that = swallows the span below and check 7
  // passes silently.
  const html = readPage(root);
  const snippet =
    '\n    </div ="a> <span class="ms-no-such-class">x</span>\n';
  const mutated = html.replace(/(<body[^>]*>)/, "$1" + snippet);
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//
  );
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("fails when an unterminated end tag swallows the markup after it", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A quoted attribute value that never closes runs to the end of the
  // document: the browser never emits the end tag and loads nothing after
  // it. The scan must report the unfinished end tag instead of degrading
  // to text and counting the swallowed script tag as a real load.
  const html = readPage(root);
  let mutated = html.replace(
    /\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/,
    ""
  );
  assert.notEqual(mutated, html, "theme.js script tag not found");
  mutated +=
    '\n</template foo="unterminated\n<script src=../design/theme.js></script>\n';
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(output, /end tag is never finished/);
});

t("fails when an asset tag sits inside raw-text element content", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // iframe/xmp/noscript content is text to the HTML tokenizer, not markup:
  // a link tag inside it never loads. The same raw-text class the style fix
  // belongs to must not let an inert tag satisfy check 8.
  const html = readPage(root);
  let mutated = html
    .replace(/\n\s*<link[^>]*design\/tokens\.css[^>]*>/, "")
    .replace(/\n\s*<link[^>]*design\/primitives\.css[^>]*>/, "")
    .replace(/\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/, "");
  assert.notEqual(mutated, html, "asset load tags not found");
  const inert =
    '\n    <xmp><link rel="stylesheet" href="../design/tokens.css"></xmp>\n' +
    '    <noscript><link rel="stylesheet" href="../design/primitives.css"></noscript>\n' +
    '    <iframe src="about:blank"><link rel="stylesheet" href="../design/tokens.css"></iframe>\n';
  mutated = mutated.replace(/(<body[^>]*>)/, "$1" + inert);
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a base href element would resolve the asset URLs elsewhere", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // <base href="/other/"> sets the document base URL: the browser parses the
  // asset hrefs against /other/, not the page directory, so the literal path
  // comparisons no longer describe what loads. The scan reports the element
  // instead of guessing. (misospace/ui#53 review finding.)
  const html = readPage(root);
  const mutated = html.replace(
    /(<link[^>]*design\/tokens\.css[^>]*>)/,
    '<base href="/other/">\n    $1'
  );
  assert.notEqual(mutated, html, "tokens link not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(output, /reference\/index\.html:\d+ a <base href> element/);
});

t("fails when a base href element sits inside a template", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The walk scans template content for uses because a clone would activate
  // them; a cloned base element would set the document base URL the same
  // way, so the verdict fires there too.
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <template><base href="/other/"></template>'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(output, /reference\/index\.html:\d+ a <base href> element/);
});

t("passes when a base element carries only target", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The frozen base URL comes from the first base element with an href
  // content attribute (HTML Standard 4.2.3): a target-only base sets no
  // base URL, so the gate must not raise a false verdict.
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, '$1\n    <base target="_blank">');
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a new design CSS file references an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Discovery, not a fixed list: a CSS file that is not one of the two named
  // assets is scanned too, so its var() uses must close. A scan that reads a
  // hard-coded set leaves the file unscanned and the gate passes silently.
  // (misospace/ui#53 review finding.)
  fs.writeFileSync(
    path.join(root, "design/extra.css"),
    ".ms-extraction-extra {\n  color: var(\n    --ms-no-such-token\n  );\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.css:\d+\)/);
});

t("passes when a new design CSS file uses only defined tokens", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The discovery scan must not raise a false verdict: a new CSS file that
  // uses a defined token keeps the gate green.
  fs.writeFileSync(
    path.join(root, "design/extra.css"),
    ".ms-extraction-extra {\n  color: var(--ms-primary);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a design JS file hides an undefined token behind JS line comments", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A /* inside a JS line comment is not a block comment: the assignment
  // between the two // lines executes, so its var() must be scanned. A
  // CSS-style stripper that treats the /* and */ as a block comment
  // swallows the use and the gate passes silently. (misospace/ui#53 review
  // finding.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    "// /*\nel.style.color = `var(\n  --ms-no-such-token\n)`;\n// */\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a design JS file uses only defined tokens behind JS line comments", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The // lines must be dropped without raising a false verdict: a
  // defined token in executable code between them keeps the gate green.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    "// /*\nel.style.color = `var(--ms-primary)`;\n// */\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a design JS file carries an undefined token only inside JS line comments", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The headline #58 case: a var() in an own-line // comment and in a
  // trailing // comment is comment text, not a use; only the defined
  // token in real code is scanned, so the gate stays green.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    '// var(--ms-no-such-token)\nel.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex character class containing //", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The // inside /[//]/ is regex text, not a line comment: the var()
  // after the regex is real code and must be scanned.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var re = /[//]/; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex character class containing /*", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The /* inside /[/*]/ is regex text, not a block comment: the var()
  // after the regex is real code and must be scanned.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var re = /[/*]/; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex with an escaped slash", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The \/ inside /a\/b/ is an escaped regex character, not the closing
  // slash: the var() after the regex is real code and must be scanned.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var re = /a\\/b/; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a regex character class containing // precedes only a defined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Guard against a false verdict: /[//]/ plus only a defined token in
  // real code keeps the gate green.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var re = /[//]/; el.style.color = "var(--ms-primary)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a division after a regex literal leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A / after a regex literal is division, not a new regex: the
  // trailing // comment must still be dropped, not scanned as code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var n = /re/ / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a keyword-named property is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // obj.in is a property name, not the `in` keyword: the / is
  // division and the trailing // comment is still dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var n = obj.in / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a control-statement closing parenthesis", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A / after if (...) opens a regex in real JS: the // inside /[//]/
  // is regex text, not a line comment, so the var() after it is real
  // code and must be scanned. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (ready) /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after typeof split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // typeof takes an operand, so a newline after it is not ASI: the /
  // on the next line opens a regex, and the // inside /[//]/ is
  // regex text, not a line comment. Clearing the keyword at the
  // line end hid the var() after it. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (x) typeof\n/[//]/; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when an object literal after typeof split across lines is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // typeof {} on the next line is an object literal operand, not a
  // block, so the / after it is division and the // comment is
  // dropped. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'typeof\n{} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a block split after yield", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // yield forbids a line terminator before its operand, so a { on
  // the next line is a block: the / after its closing } opens a
  // regex, not division. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function* g() { yield\n{} /[//]/; el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a block split after yield with a trailing space", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A trailing space flushes yield before the line end; the
  // line-end keyword clear must still apply, so a { on the next
  // line is a block and the / after it opens a regex.
  // (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function* g() { yield \n{} /[//]/; el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a block split after throw", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // throw forbids a line terminator before its operand, so the
  // scanner treats a { on the next line as a block, not an
  // operand: the / after its closing } opens a regex. (Review
  // finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() { throw\n{} /[//]/; el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a block-closing brace", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A / at statement position after a block-closing } opens a regex:
  // the // inside /[//]/ is regex text and the var() after it is real
  // code. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (ready) { } /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a division after a postfix ++ leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // x++ is a value, so the / is division, not a regex opener: the
  // // comment must be dropped, not scanned. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'x++ / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a division after a postfix -- leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same as ++: x-- / 2 is division, the trailing // is a comment.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'x-- / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a division after an identifier with a digit leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Digits continue an identifier: foo1return is one identifier,
  // not the keyword return, so the / is division and the trailing
  // // comment is dropped. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'foo1return / 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when an expression-parenthesised value is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // (x) is a value, not a control header: the / is division and the
  // trailing // comment must be dropped, not treated as a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    '(x) / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when an object literal is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // } closing an object literal is a value, not a block: the / is
  // division and the trailing // comment must be dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var o = { a: 1 } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when an object literal after return is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // return {a:1} is a value: the / is division, not a regex opener.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() { return { a: 1 } / 2; } el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a method named like a control keyword is called and divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // a.if(x) is a property call, not an if header: the / is division.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'a.if(x) / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a function expression body is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A function body is a value in expression position: the / after
  // its closing } is division, not a regex opener.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var f = function() { } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when an arrow function body is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An arrow function is a value: the / after its body is division.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var f = () => { } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a regex follows a postfix increment plus a binary plus", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // x+++ is x++ followed by binary +, so the / opens a regex and
  // the var() after it is real code. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'x+++ /[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a function declaration body", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A function declaration's closing } is statement position, so
  // the / opens a regex and the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after else", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // else takes a statement, so a / there opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (x) {} else /[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
});

t("fails when an undefined token follows a regex after throw", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // throw takes an expression, so the / after it opens a regex: the //
  // inside /[//]/ is regex text, not a line comment, and the var()
  // after it is real code. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'throw /[//]/; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a function expression thrown is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // throw function(){} is an expression, not a declaration: the /
  // after its body is division, so the trailing // comment is dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'throw function() { } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after export default", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // export default takes an expression, so the / after default opens
  // a regex and the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'export default /[//]/; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after an exported default function declaration", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // export default function f(){} is a declaration (HoistableDeclaration),
  // not an expression: the / after its body opens a regex, so the //
  // inside /[//]/ is regex text and the var() after it is real code.
  // default must not force func_decl to false. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'export default function f() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a function expression assigned to a variable is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // var f = function(){} is an expression, not a declaration: the /
  // after its body is division, so the trailing // comment is dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var f = function() { } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when an object literal as export default is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // export default {a:1} is an object literal: the / after its }
  // is division, not a regex opener.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'export default { a: 1 } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a spread operator", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // ... takes an expression, so the / after it opens a regex and the
  // var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var a = [.../[//]/]; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a decimal point is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A single dot is a value marker, not the spread operator: the /
  // after 1. is division and the trailing // comment is dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var n = 1. / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a member named like a keyword follows a decimal point and is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // 1..default is a decimal point plus member access, not the spread
  // operator: the / is division and the trailing // comment is dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var n = 1..default / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a label block", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // foo: {} is a labeled block, not an object literal: the / after
  // its closing } opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'foo: {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
});

t("fails when an undefined token follows a regex split after a newline plus", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // x+ on one line and + /re/ on the next is not postfix x++:
  // the / opens a regex and the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'x+\n+ /[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
});

t("passes when a nested object literal after a colon is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // { b: 1 } inside an object literal is an object, not a block:
  // the / after its } is division and the // comment is dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var o = { a: { b: 1 } / 2 }; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a function expression returned directly is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // return function(){} is an expression, not a declaration: the
  // / after its body is division.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function outer() { return function() { } / 2; } el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a typed inline script carries an undefined token only inside a JS line comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Inline scripts go through the same JS stripping as design .js
  // files: the trailing // comment is dropped, and only the defined
  // token in real code is scanned.
  mutate(
    root,
    PAGE,
    '<script src="../design/theme.js"></script>',
    '<script src="../design/theme.js"></script>\n' +
      '    <script type="text/javascript">document.body.style.color = "var(--ms-border)"; // var(--ms-no-such-token)</script>'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when the page uses a class defined only in a design CSS file it does not load", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A class defined only in an extra design CSS file the page does not link
  // renders unstyled: the scan reports it as defined only in CSS the page
  // does not load, instead of passing the class without its styles.
  // (misospace/ui#53 review finding.)
  fs.writeFileSync(
    path.join(root, "design/extra.css"),
    ".ms-extraction-extra {\n  color: #0f172a;\n}\n"
  );
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <span class="ms-extraction-extra"></span>'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: ms-\* classes used in the reference page are defined only in design CSS the page does not load:/
  );
  assert.match(
    output,
    /ms-extraction-extra \(reference\/index\.html:\d+\) defined in design\/extra\.css/
  );
});

t("passes when the page loads a new design CSS file that defines the class it uses", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The loaded-stylesheet rule must not raise a false verdict: once the page
  // links the extra CSS file, the class it defines resolves and the gate
  // stays green.
  fs.writeFileSync(
    path.join(root, "design/extra.css"),
    ".ms-extraction-extra {\n  color: #0f172a;\n}\n"
  );
  const html = readPage(root);
  const mutated = html
    .replace(
      /(<link[^>]*design\/primitives\.css[^>]*>)/,
      '$1\n    <link rel="stylesheet" href="../design/extra.css">'
    )
    .replace(
      /(<body[^>]*>)/,
      '$1\n    <span class="ms-extraction-extra"></span>'
    );
  assert.notEqual(mutated, html, "anchors not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a new design JS file references an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The theme script is scanned because its strings can carry CSS; a new JS
  // file under design/ is scanned the same way, by discovery.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'window.msExtraction = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when design/ carries a file the scan cannot read", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Fail closed on a design file type the scan cannot read: an SVG or HTML
  // file under design/ could carry a var() use in a style attribute that
  // this scan never sees, so the gate fails on the file instead.
  fs.writeFileSync(
    path.join(root, "design/notes.md"),
    "# Extraction notes\n\nNo tokens here.\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: design\/ carries a file the scan cannot read:/);
  assert.match(output, /design\/notes\.md a design file the scan cannot read/);
});

t("fails when a design CSS file in a subdirectory references an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Discovery is recursive: a CSS file under a design/ subdirectory is
  // enumerated and scanned like a top-level one.
  fs.mkdirSync(path.join(root, "design/nested"));
  fs.writeFileSync(
    path.join(root, "design/nested/extra.css"),
    ".ms-extraction-nested {\n  color: var(--ms-no-such-token);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/nested\/extra\.css:\d+\)/);
});

t("fails when a design file cannot be read", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A dangling symlink is enumerated by discovery but cannot be read; its
  // content could carry a var() use the scan never sees. Reading it as
  // empty would pass the gate without a verdict, so the scan reports the
  // file instead.
  fs.symlinkSync(
    "/nonexistent/misospace-ui-extraction-target.css",
    path.join(root, "design/dangling.css")
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: design\/ carries a file the scan cannot read:/);
  assert.match(output, /design\/dangling\.css a design file the scan cannot read/);
});

t("fails quickly on a FIFO under design/ instead of blocking the scan", (context) => {
  const root = makeRepoCopy("ms-validate-extraction-");
  const fifoPath = path.join(root, "design/x.css");
  const fifo = spawnSync("mkfifo", [fifoPath]);
  if (fifo.error || fifo.status !== 0) {
    context.skip("mkfifo unavailable");
    return;
  }
  // A dedicated run with a timeout, not runValidate: the point is that the
  // gate fails fast instead of blocking on opening the FIFO. The copy's
  // validate.sh runs the suite itself, so keep the fixture stand-down.
  const result = spawnSync("bash", ["scripts/validate.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, MS_UI_NAMESPACING_FIXTURE: "1" },
  });
  const output = (result.stdout || "") + (result.stderr || "");
  assert.equal(result.error, undefined, output);
  assert.equal(result.status, 1, output);
  assert.match(output, /FAIL:.*design\/x\.css/);
  assert.match(output, /neither a regular file nor a readable symlink/);
});

t("fails quickly on a symlink to a FIFO under design/ instead of blocking the scan", (context) => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A symlink passes -L, but following it opens the FIFO and blocks the
  // same way as a direct FIFO entry, so the guard must look through it.
  // The FIFO itself lives outside design/ so only the symlink is enumerated.
  const fifo = spawnSync("mkfifo", [path.join(root, "fifo-target")]);
  if (fifo.error || fifo.status !== 0) {
    context.skip("mkfifo unavailable");
    return;
  }
  fs.symlinkSync(
    path.join(root, "fifo-target"),
    path.join(root, "design/link.css")
  );
  const result = spawnSync("bash", ["scripts/validate.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, MS_UI_NAMESPACING_FIXTURE: "1" },
  });
  const output = (result.stdout || "") + (result.stderr || "");
  assert.equal(result.error, undefined, output);
  assert.equal(result.status, 1, output);
  assert.match(output, /FAIL:.*design\/link\.css/);
  assert.match(output, /neither a regular file nor a readable symlink/);
});

t("fails when a var() name carries non-ASCII identifier characters", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // --ms-primaryé is a distinct token from --ms-primary: a browser reads the
  // non-ASCII byte as part of the identifier, so the undefined use is real.
  // A scan that stops at the first non-ASCII byte records the defined
  // --ms-primary and passes the use silently. (misospace/ui#53 review
  // finding.)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: var(--ms-primaryé);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-primaryé \(design\/primitives\.css:\d+\)/);
});

t("passes when a non-ASCII token is defined and used", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The full-identifier read must not raise a false verdict: a token whose
  // name carries a non-ASCII character, defined in tokens.css and used in
  // the design CSS, resolves and the gate stays green.
  fs.appendFileSync(
    path.join(root, "design/tokens.css"),
    "\n:root {\n  --ms-extraction-primaryé: #0f172a;\n}\n"
  );
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: var(--ms-extraction-primaryé);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a non-ASCII ms-* class is defined and used", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The defined-class read carries non-ASCII bytes too, the same identifier
  // characters the token read uses: a class defined in the design CSS and
  // used on the page resolves, and the gate stays green.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-primaryé {\n  color: #0f172a;\n}\n"
  );
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <span class="ms-extraction-primaryé"></span>'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a var() inside a quoted CSS string names an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A var() inside a "..." or '...' string is string content, not a use:
  // the gate must not report the undefined name. (misospace/ui#54)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)";\n  content: \'var(--ms-no-such-token)\';\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when an escaped quote inside a string precedes a var() in the string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An escaped quote does not close the string, so the var() text after it
  // is still string content. (misospace/ui#54)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "a \\" var(--ms-no-such-token)";\n  content: \'a \\\' var(--ms-no-such-token)\';\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a real undefined token follows a string naming an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The string use is ignored, but skipping the string must not swallow
  // the real var() after it. The real use carries a distinct name so the
  // verdict proves the real use, not the string, was detected.
  // (misospace/ui#54)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)";\n  color: var(--ms-no-such-token-after-string);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token-after-string \(design\/primitives\.css:\d+\)/);
});

t("passes when .ms-x::before content has var(--ms-nope) as string content", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The var() is string content, not a use: a content string naming an
  // undefined token must not fail the gate. (misospace/ui#54)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x::before {\n  content: "var(--ms-nope)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a real var(--ms-nope) appears outside a string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A real var(--ms-nope) outside a string must still fail.
  // (misospace/ui#54)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x {\n  color: var(--ms-nope);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-nope \(design\/primitives\.css:\d+\)/);
});

t("fails when a real undefined token follows a multi-line string naming an undefined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An unescaped newline ends the first string as a bad-string token, so
  // the var() on the next line and the real var() after the closing quote
  // are both scanned, not swallowed into one multi-line string.
  // (misospace/ui#54, #61 review)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)\n    var(--ms-no-such-token)";\n  color: var(--ms-no-such-token-after-multiline);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  // The next-line var() itself, not only the one after the closing quote:
  // pinning both stops a fix that still swallows the next line passing.
  assert.match(output, /--ms-no-such-token \(design\/primitives\.css:\d+\)/);
  assert.match(output, /--ms-no-such-token-after-multiline \(design\/primitives\.css:\d+\)/);
});

t("fails explicitly when a string is still open at end of file", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // No trailing newline: the string runs to end of text, not to a
  // newline, so it is unterminated and reported (the trailing-newline
  // element split() leaves must not be mistaken for a newline that
  // already ended it).
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "never closed'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: the token check cannot extract these var\(\) references:/);
  assert.match(
    output,
    /design\/primitives\.css:\d+ a string is never closed/
  );
});

t("fails when an undefined token follows a bad-string terminated by a newline", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The first "oops string ends at the newline, so the var() after it is
  // a real use, not string content paired with the quote before "abc".
  // (misospace/ui#61 review)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { content: "oops\n; color: var(--ms-missing); content: "abc"; x: "oops\n; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
  // Both "oops strings end at a newline, so neither is unterminated.
  assert.doesNotMatch(output, /a string is never closed/);
});

t("passes when a backslash escapes the newline continuing a string past a var()", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A backslash at end of line escapes the newline, so the string
  // continues and both var() texts stay string content.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)\\\n    var(--ms-no-such-token)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an escaped form feed before a line feed ends the string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An escaped FF is one newline, so the LF after it is a second,
  // unescaped newline: the string ends there. The /* on the next line
  // is a comment and the var() after it is a real use, not string
  // content paired with the quote before "x". (misospace/ui#61 review)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { content: "a\\\f\n/* " */ color: var(--ms-missing); content: "x"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
  assert.doesNotMatch(output, /a string is never closed/);
});

t("passes when a backslash escapes the CR of a CRLF continuing a string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A backslash before CR escapes the whole CRLF newline, so the
  // string continues and both var() texts stay string content.
  // (misospace/ui#61 review)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { content: "var(--ms-no-such-token)\\\r\n var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails explicitly when a comment opens after a bad-string terminated by a form feed", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // FF is a newline too: the string ends there, so the /* after it
  // opens a comment (never closed) instead of string content.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "oops\f  /* never closed\n  color: var(--ms-primary);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: the token check cannot extract these var\(\) references:/);
  assert.match(
    output,
    /design\/primitives\.css:\d+ a \/\* comment is never closed/
  );
});

t("fails explicitly when a comment opens after a bad-string terminated by a newline", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The /* on the next line is a comment opener, not string content:
  // the comment never closes, so the gate reports it instead of treating
  // the rest of the file as one unterminated string.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-extraction-test {\n  content: "oops\n  /* never closed\n  color: var(--ms-primary);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: the token check cannot extract these var\(\) references:/);
  assert.match(
    output,
    /design\/primitives\.css:\d+ a \/\* comment is never closed/
  );
});

t("fails when an undefined token follows an escaped double quote in a custom-property name", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // \" is an escaped quote: part of the custom-property name, not a string
  // opener. Pairing the two escaped quotes as a string swallowed the real
  // var() between them. (misospace/ui#61 review)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { --ms-foo\\": var(--ms-missing); --ms-bar\\": 1; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
  assert.doesNotMatch(output, /a string is never closed/);
});

t("fails when an undefined token follows an escaped single quote in a custom-property name", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same class as the double-quote case, for the single-quote string form.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-x { --ms-foo\\': var(--ms-missing); --ms-bar\\': 1; }\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
  assert.doesNotMatch(output, /a string is never closed/);
});

t("fails when an undefined token follows an escaped quote after a digit", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // 9\" is a dimension-like token: the backslash escapes the quote, so it
  // is not a string opener. The scan reached the quote after skipping the
  // backslash as a mid-identifier continuation and paired the two quotes.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { 9\\": var(--ms-missing); 9\\": 1; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
  assert.doesNotMatch(output, /a string is never closed/);
});

t("fails when an undefined token follows an escaped comment opener in a custom-property name", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // \/* is an escaped slash plus a star, not a comment opener: the stripper
  // read it as /* and reported an unclosed comment instead of scanning the
  // real var().
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { --ms-foo\\/*: var(--ms-missing); }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
  assert.doesNotMatch(output, /a \/\* comment is never closed/);
});

t("passes when a doubled backslash before a quote opens a real string", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // \\ is an escaped backslash, so the quote after it is a real string
  // opener: the var() text inside the string is string content, not a use.
  // A scan that skips the second backslash as escaping the quote reports
  // a false missing token. (misospace/ui#61 review, reviewer finding)
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { 9\\\\": var(--ms-missing); 9\\\\": 1; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a hex escape for a quote in a custom-property name", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // \22 decodes to a quote but carries no literal quote character, so it
  // is part of the name and the var() after it is a real use.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { --ms-foo\\22: var(--ms-missing); --ms-bar\\22: 1; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
});

t("fails when a var() function name is split by a hex escape and its terminating space", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // \76 followed by its terminating space decodes to v, so \76 ar( is a
  // var() call: the backslash handling must not consume the escape and
  // then read only the remaining ar( as the identifier.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    "\n.ms-extraction-test {\n  color: \\76 ar(--ms-missing);\n}\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(design\/primitives\.css:\d+\)/);
});

t("passes when an escaped quote in a custom-property name precedes a defined token", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The escape handling must not raise a false verdict: the names stay
  // --ms- prefixed once decoded and the var() names a defined token.
  fs.appendFileSync(
    path.join(root, "design/primitives.css"),
    '\n.ms-x { --ms-foo\\": color: var(--ms-primary); --ms-bar\\": 1; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows an escaped quote in a style element", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Style-element content runs through the same strip_css_comments and
  // scan_css pair as design CSS, so the escaped quote there is not a
  // string opener either. (misospace/ui#61 review)
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <style>.demo-extraction { 9\\": var(--ms-missing); 9\\": 1; }</style>\n'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-missing \(reference\/index\.html:\d+\)/);
  assert.doesNotMatch(output, /a string is never closed/);
});

t("fails when a stylesheet link's rel is preceded by a digit", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Attribute names run to whitespace, /, or = in the tokenizer: 1rel is
  // one attribute named "1rel", not rel. A parser that skips characters
  // that cannot start its name pattern reads rel and counts the asset
  // the browser never loads. (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<link rel="stylesheet" href="../design/tokens.css" />',
    '<link 1rel="stylesheet" href="../design/tokens.css" />'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a stylesheet link's rel is preceded by an equals sign", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An = in before-attribute-name state starts an attribute named "=rel",
  // not rel: the link has no rel and does not apply the stylesheet.
  // (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<link rel="stylesheet" href="../design/tokens.css" />',
    '<link =rel="stylesheet" href="../design/tokens.css" />'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a class is defined only inside a CSS comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A selector that appears only in a comment is not a definition: the
  // class used on the page has no rule and must fail check 7. (misospace/
  // ui#53 review finding.)
  mutate(
    root,
    "design/primitives.css",
    ".ms-btn {",
    "/* .ms-comment-only { color: red; } */\n.ms-btn {"
  );
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, '$1\n    <span class="ms-comment-only"></span>');
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-comment-only \(reference\/index\.html:\d+\)/);
});

t("fails when a class appears only inside a quoted CSS declaration value", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A .ms-* name inside a string is not a selector: the class used on
  // the page has no rule and must fail check 7. (misospace/ui#53 review
  // finding.)
  mutate(
    root,
    "design/primitives.css",
    ".ms-btn {",
    '.ms-btn { content: ".ms-string-only"; }\n.ms-btn {'
  );
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, '$1\n    <span class="ms-string-only"></span>');
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-string-only \(reference\/index\.html:\d+\)/);
});

t("fails when a token is defined only inside a CSS comment in tokens.css", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A declaration inside a multi-line comment is not a definition: a
  // var() use of the name must fail check 6. (misospace/ui#53 review
  // finding.)
  mutate(
    root,
    "design/tokens.css",
    ":root {",
    "/*\n--ms-comment-only: #000;\n*/\n:root {"
  );
  mutate(
    root,
    "design/primitives.css",
    ".ms-btn {",
    ".ms-comment-token { color: var(--ms-comment-only); }\n.ms-btn {"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-comment-only \(design\/primitives\.css:\d+\)/);
});

t("fails when a required asset carries an integrity attribute", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The gate cannot verify an SRI hash, so an asset carrying integrity
  // metadata fails closed: a wrong hash would make the browser reject
  // the asset, and the scan cannot tell a right one from a wrong one.
  // (misospace/ui#53 review finding.)
  mutate(
    root,
    PAGE,
    '<link rel="stylesheet" href="../design/tokens.css" />',
    '<link rel="stylesheet" href="../design/tokens.css" integrity="sha384-deadbeef" />'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a class appears only mid-string in a CSS declaration value", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A .ms-* name inside a quoted string is not a selector, even when
  // it is not at the start of the string. (misospace/ui#53 review
  // finding.)
  mutate(
    root,
    "design/primitives.css",
    ".ms-btn {",
    '.ms-btn { content: "example .ms-midstring"; }\n.ms-btn {'
  );
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, '$1\n    <span class="ms-midstring"></span>');
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-midstring \(reference\/index\.html:\d+\)/);
});

t("fails when a class appears only as a custom-property value", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A .ms-* name inside a rule block is a declaration value, not a
  // selector. (misospace/ui#53 review finding.)
  mutate(
    root,
    "design/primitives.css",
    ".ms-btn {",
    ".ms-btn { --ms-example: .ms-value-only; }\n.ms-btn {"
  );
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, '$1\n    <span class="ms-value-only"></span>');
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-value-only \(reference\/index\.html:\d+\)/);
});

t("fails when a class appears only in an at-rule selector condition", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // @supports selector(...) tests a selector; it does not define the
  // class. (misospace/ui#53 review finding.)
  mutate(
    root,
    "design/primitives.css",
    ".ms-btn {",
    "@supports selector(.ms-prelude-only) { .ms-btn { color: red; } }\n.ms-btn {"
  );
  const html = readPage(root);
  const mutated = html.replace(/(<body[^>]*>)/, '$1\n    <span class="ms-prelude-only"></span>');
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-prelude-only \(reference\/index\.html:\d+\)/);
});

t("fails when a stray quote in an end-tag name hides a comment with fake asset tags", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A "/" ends the tag name only in the name region: </div"foo> is one
  // end tag named div"foo, so the "<!--" after it opens a real comment
  // and the asset tags inside it never load. A pre-pass that ends the
  // name at the "/" and opens a quoted value at the stray quote desyncs
  // and leaves the comment unstripped, counting the fake assets.
  // (misospace/ui#56)
  const html = readPage(root);
  let mutated = html
    .replace(/\n\s*<link[^>]*design\/tokens\.css[^>]*>/, "")
    .replace(/\n\s*<link[^>]*design\/primitives\.css[^>]*>/, "")
    .replace(/\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/, "");
  assert.notEqual(mutated, html, "asset load tags not found");
  const fake =
    '\n    </div"foo> <!-- <link rel="stylesheet" href="../design/tokens.css"> ' +
    '<link rel="stylesheet" href="../design/primitives.css"> ' +
    '<script src="../design/theme.js"></script> -->\n';
  mutated = mutated.replace(/(<body[^>]*>)/, "$1" + fake);
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a stray </style> before a comment hides fake asset tags", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An end tag does not open raw text: only a start tag does. A stray
  // </style> before a comment must not switch the pre-pass into raw-text
  // mode, or it copies the comment through the end of the page (no later
  // </style> exists) and the walker counts the asset tags inside the
  // comment. The real load tags are dropped, so the fake ones are the
  // only candidates. (misospace/ui#56)
  const html = readPage(root);
  let mutated = html
    .replace(/\n\s*<link[^>]*design\/tokens\.css[^>]*>/, "")
    .replace(/\n\s*<link[^>]*design\/primitives\.css[^>]*>/, "")
    .replace(/\n\s*<script[^>]*design\/theme\.js[^>]*><\/script>/, "");
  assert.notEqual(mutated, html, "asset load tags not found");
  const fake =
    '\n    </style> <!-- <link rel="stylesheet" href="../design/tokens.css"> ' +
    '<link rel="stylesheet" href="../design/primitives.css"> ' +
    '<script src="../design/theme.js"></script> -->\n';
  mutated = mutated.replace(/(<body[^>]*>)/, "$1" + fake);
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when an undefined class follows an unquoted value with an equals sign and a quote", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // data-x=foo="x is one unquoted value: the second "=" and the quote
  // are value characters (the first "=" already moved to the unquoted
  // value, and a quote opens a value only in before-value position), so
  // the div ends at the ">" after x and the following tags are walked
  // separately, surfacing the undefined class. A collector that opens a
  // quoted value on any "=" pairs the div's quote with <b>'s title
  // quote and ends the div at <b>'s ">", leaving a bare <span class="
  // whose class value then pairs with the real span's class quote and
  // hides the class. (misospace/ui#56)
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <div data-x=foo="x> <b title="t> <span class=" <span class="ms-no-such-class"></span>"></div>'
  );
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("fails when an undefined class follows a name ending in / before an equals sign and quote", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A "/" in attribute-name state reconsumes in after-attribute-name, then
  // the self-closing state reconsumes the next character in
  // before-attribute-name: in <div foo/="> the "=" starts a new attribute
  // named "=", the quote is a name character, and the div ends at ">".
  // Sending "/" to after-attribute-name instead would read "=" as opening
  // a value and swallow the span as a quoted value. (misospace/ui#56)
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <div foo/="> <span class="ms-no-such-class"></span> </div>'
  );
  assert.notEqual(mutated, html, "body anchor not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: ms-\* classes used in reference\/index\.html but not defined in design\//);
  assert.match(output, /ms-no-such-class \(reference\/index\.html:\d+\)/);
});

t("fails explicitly when an end tag with = =\" opens an unterminated quoted value", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Per HTML Standard 13.2.5.32-35, in </div = ="a> the first "=" starts
  // a name, whitespace moves to after-name, and the second "=" moves to
  // before-value, so the quote opens a "..." value. The span's single
  // quotes do not close a double-quoted value, so the end tag never
  // finishes. The snippet goes at end of file: a double quote later in
  // the page would close the value and end the tag at the next ">".
  // (misospace/ui#56)
  fs.appendFileSync(
    path.join(root, PAGE),
    '\n    </div = ="a> <span class=\'ms-no-such-class\'></span>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page has markup the scan cannot verify:/);
  assert.match(output, /reference\/index\.html:\d+ <\/div end tag is never finished/);
});

t("passes when a stray quote in an unquoted attribute value precedes a defined class", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A quote in an unquoted value is a literal character: the tag ends at
  // the next ">", the span after it is real markup, and ms-badge is
  // defined, so the gate must stay green. The trailing quote rebalances
  // the quote pairing of check 9's separate, naive tag collector (not
  // part of this change), the same way the existing unquoted-quote test
  // does; the checks 6-8 parsers read the quote as a value character.
  // (misospace/ui#56)
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <div data-x=foo"bar> <span class="ms-badge"></span> "</div>'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a quoted value opened after two spaces before = swallows an undefined class", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Whitespace in after-attribute-name stays there, so the "=" after the
  // two spaces moves to before-value and the quote opens a quoted value
  // that swallows the span up to the class quote. Resetting to
  // before-name on the second space makes "=" start a name and the quote
  // a name character, ending the div at the first ">" and reporting the
  // span. The trailing quote rebalances the quote pairing of check 9's
  // separate, naive tag collector, as in the unquoted-value test above.
  // (misospace/ui#56)
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <div foo  ="x> <span class="ms-no-such-class"></span> "'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a quoted value on an end tag opened after two spaces before = swallows an undefined class", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The end-tag walker's after-attribute-name state must likewise stay
  // there on whitespace: the "=" moves to before-value and the quote
  // opens a value that swallows the span. Resetting to before-name ends
  // the end tag at the first ">" and reports the span as markup.
  // (misospace/ui#56)
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    </div foo  ="a> <span class="ms-no-such-class"></span>'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a link inside a quoted value opened after two spaces before = is the only tokens load", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The <!-- --> and the link sit inside foo's quoted value, after a ">"
  // inside that value. The pre-pass and the collector must both keep the
  // value open past that ">": ending the tag there strips the comment
  // and walks the link as markup, so dropping the real tokens link
  // passes on a fake one. The fixed pre-pass keeps the comment inside
  // the value, so the link never loads. (misospace/ui#56)
  mutate(root, PAGE, '<link rel="stylesheet" href="../design/tokens.css" />', "");
  const html = readPage(root);
  const mutated = html.replace(
    /(<body[^>]*>)/,
    '$1\n    <div foo  ="x> <!-- --> <link rel="stylesheet" href="../design/tokens.css"> "></div>'
  );
  assert.notEqual(mutated, html, "body tag not found");
  writePage(root, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("passes a clean repo", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined in tokens\.css/);
  assert.match(output, /ok: all ms-\* classes used in the reference page are defined/);
  assert.match(output, /ok: reference page loads the shipped assets/);
});

t("fails when an undefined token follows a regex after a for await header", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A / after for await (...) opens a regex in real JS: the // inside
  // /[//]/ is regex text, not a line comment, so the var() after it
  // is real code and must be scanned.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'async function f() { for await (const x of xs) /[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration with a heritage call", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The { after factory() is a class-declaration body, not an object
  // literal: its closing } is statement position, so the / after it
  // opens a regex and the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends factory() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex as class heritage", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // `extends` takes an expression, so a / after it opens a regex:
  // the // inside /[//]/ is regex text, not a line comment, so the
  // var() after it is real code and must be scanned.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends /[//]/.constructor {} ; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex as class heritage split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The heritage expression may start on the next line: `extends`
  // must survive the line end as a regex-opener keyword.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends\n/[//]/.constructor {} ; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a property named extends is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // obj.extends is a property name, not the heritage keyword: the /
  // is division and the trailing // comment must be dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var n = obj.extends / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex as class heritage glued to a comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A comment is a token boundary: class X/*c*/extends must not
  // merge the name and the heritage keyword into one word.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X/*c*/extends /[//]/.constructor {} ; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex as class heritage after a comment before the class name", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // class/*c*/X must flush `class` as a word, not merge it with
  // the class name, so the heritage extends is recognised.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class/*c*/X extends /[//]/.constructor {} ; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a bare extends identifier is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // `extends` is a contextual keyword, not a reserved word: as a
  // plain identifier it is a value, so the / is division and the
  // trailing // comment must be dropped. Only a heritage extends
  // (while a class is pending) opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var extends = 10; var n = extends / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after the outer class body following a heritage function", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The heritage function body is not the class body: the outer
  // class body that follows it is a declaration body, so its
  // closing } is statement position and the / opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends function() {} {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when a bare extends inside a heritage call is divided and a later regex follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The inner extends is an identifier argument, not heritage:
  // its / is division, and the /[//]/ after the class body opens
  // a regex, so the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends factory(extends / 2) {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when a bare extends inside a heritage function body is divided and a later regex follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The extends inside the heritage function body is an
  // identifier, not heritage: its / is division, and the
  // /[//]/ after the outer class body opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends function() { return extends / 2; } {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a heritage function expression is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The function body is not the pending class body: its closing }
  // is a value, so the / is division and the trailing // comment
  // must be dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends function() {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a heritage class expression is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A class after `extends` is a class expression, a value: the /
  // is division and the trailing // comment must be dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends class {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a class expression with a heritage call is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // var C = class ... {} is a class expression, a value: the / is
  // division and the trailing // comment must be dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var C = class extends factory() {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a class expression is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A bare class expression is a value: the / is division and the
  // trailing // comment must be dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var C = class {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a class declaration with a nested class in a heritage call", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The inner class body inside factory(...) is at pdepth 1 and must
  // not consume the outer pending class: the outer { after the call
  // is a class-declaration body, so the / after it opens a regex and
  // the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends factory(class Y {}) {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration with a parenthesised nested class in heritage", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same as the nested heritage call, but the nested class is
  // parenthesised: its body is at pdepth 1, the outer body at pdepth
  // 0, so the outer { is a class-declaration body and the / after
  // it opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends (class Y {}) {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration after a switch case", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A class after a switch `case 1:` colon is a declaration, not a
  // class expression: its closing } is statement position, so the /
  // after it opens a regex and the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'switch (x) { case 1: class Y {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration after a switch default", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A class after a switch `default:` colon is a declaration: its
  // closing } is statement position, so the / after it opens a regex
  // and the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'switch (x) { default: class Y {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a class expression in a ternary alternative is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A class after a ternary `:` is a class expression, a value: the
  // / is division and the trailing // comment must be dropped. A
  // blanket prev_sig ":" declaration rule would misclassify it.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var n = cond ? A : class {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a class expression under an object-property default key is divided", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // `{ default: class {} }` is an object literal, not a switch body:
  // the class is an expression, a value, so the / is division and
  // the trailing // comment must be dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var o = { default: class {} } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a class declaration after a switch case with a parenthesised ternary", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The `:` inside `case (cond ? a : b)` is at a deeper paren depth
  // than the `case` word, so it is inside the case expression and
  // must not consume case_pending: the terminating `:` after `)`
  // makes the class a declaration, its closing } is statement
  // position, so the / after it opens a regex and the var() after
  // it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'switch (x) { case (cond ? a : b): class Y {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration after a switch case with an unparenthesised ternary", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The `:` answering the ternary `?` in `case cond ? a : b` is at the
  // recorded depth, so case_ternary must absorb it: only the next
  // `:` makes the class a declaration, its closing } is statement
  // position, so the / after it opens a regex and the var() after
  // it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'switch (x) { case cond ? a : b: class Y {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration after a switch case with a ternary numeric literal", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // `cond ?.5` is a ternary with numeric literal .5, not optional
  // chaining: the `?` counts, so the `:` answering it does not
  // terminate the case and the next `:` makes the class a
  // declaration, whose closing } is statement position.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'switch (x) { case cond ?.5 : b: class Y {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration after a switch case with an object literal", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The `:` inside `case {a: 1}` is at a deeper brace depth than the
  // `case` word, so it is inside the case expression and must not
  // consume case_pending: the terminating `:` after `}` makes the
  // class a declaration, its closing } is statement position, so
  // the / after it opens a regex and the var() after it is real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'switch (x) { case {a: 1}: class Y {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after return split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A line terminator after return ends the statement, so the /
  // on the next line opens a regex, not division after the if
  // header's ): the // inside /[//]/ is regex text, not a line
  // comment, and the var() after it is real code. The line-end
  // keyword clear must also reset prev_sig to statement position.
  // (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() { if (x) return\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after return split across lines with a trailing space", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A trailing space flushes return before the line end; the
  // line-end keyword clear and prev_sig reset must still apply,
  // so the / on the next line opens a regex. (Review finding
  // on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() { if (x) return \n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after yield split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same line-end ASI class as return: a line terminator after
  // yield ends the statement, so the / on the next line opens a
  // regex, not division after the if header's ). The line-end
  // keyword clear must also reset prev_sig to statement position.
  // (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function* g() { if (x) yield\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after throw split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same line-end class as return and yield: the scanner treats a
  // line terminator after throw fail-closed as ending the
  // statement (as it does for throw\n{}), so the / on the next
  // line opens a regex and the // inside /[//]/ is regex text.
  // (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() { if (x) throw\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after debugger split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // debugger is a statement that ends at the line boundary (ASI), so
  // the / on the next line opens a regex, not division: the // inside
  // /[//]/ is regex text, not a line comment, and the var() after it
  // is real code. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'debugger\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after debugger split across lines with a trailing space", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A trailing space flushes debugger before the line end; the
  // line-end keyword clear must still apply. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'debugger \n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after break split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // break ends at the line boundary (ASI; a label must be on the same
  // line), so the / on the next line opens a regex. (Review finding
  // on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'while (x) { break\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after continue split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same line-end ASI class as break: continue ends the statement at
  // the line boundary, so the / on the next line opens a regex.
  // (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'while (x) { continue\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a division after a property named debugger split across lines leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // obj.debugger is a property name (word_dot), not the debugger
  // statement: the line-end keyword clear must not reset prev_sig,
  // so the / on the next line is division and the trailing // comment
  // is dropped. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x = obj.debugger\n/ 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a regex follows a genuine return after a property named return split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The second return is genuine, not a property: word_dot must
  // not go stale from obj.return, or the line-end reset is skipped
  // and the / on the next line reads as division. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() { obj.return\nreturn\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when a regex follows typeof after a spread operator", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // ... is the spread operator, not member access: typeof is a
  // genuine keyword and the / opens a regex. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    '[...typeof /[//]/]; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a division after a property named return on a digit-ending identifier split across lines leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // foo1.return is a property name: the decimal-point guard on
  // dot_pending must not mistake an identifier ending in a digit
  // for a number. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x = foo1.return\n/ 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a division after a property named return split across lines leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // obj.return is a property name (word_dot), not the return
  // keyword: the line-end keyword clear must not reset prev_sig,
  // so the / on the next line is division and the trailing //
  // comment is dropped, not scanned. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x = obj.return\n/ 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a labeled break split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A break label is on the same line as the keyword, so at the line
  // end prev_word holds the label and prev_prev_word the keyword: the
  // statement still ends at the line boundary (ASI) and the / on the
  // next line opens a regex, not division. The label must not defeat
  // the line-end keyword reset. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'outer: while (x) { foo()\nbreak outer\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a labeled continue split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same line-end ASI class as a labeled break: continue with a label
  // ends at the line boundary, so the / on the next line opens a
  // regex and the // inside /[//]/ is regex text. (Review finding
  // on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'outer: while (x) { foo()\ncontinue outer\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a division after a property named break split across lines leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // obj.break is a property name (word_dot), not the break
  // keyword: the line-end keyword clear must not reset prev_sig,
  // so the / on the next line is division and the trailing // comment
  // is dropped. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x = obj.break\n/ 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a class declaration with a computed heritage expression", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // [ and ] do not move pdepth, so the { of the object literal inside
  // bases[{}] sits at the class's recorded pdepth and must not consume
  // the pending class body: the real body { after ] is a
  // class-declaration body, its closing } is statement position, and
  // the / after it opens a regex. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends bases[{}] {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration with a nested class in a computed heritage expression", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A nested class inside the computed heritage expression saves and
  // restores the outer pending class together with its bracket depth:
  // the outer body { after ] is still a class-declaration body. (Review
  // finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'class X extends bases[{ class Y {} }] {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a labeled break with a trailing space split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A trailing space flushes the label before the line end; the
  // bc_label line-end reset must still apply. (Review finding on
  // #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'outer: while (x) { foo()\nbreak outer \n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a division after an identifier following a multi-line comment after break leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A line terminator inside a block comment is a line terminator
  // for ASI: break /*c\n*/ outer is break; plus an outer expression
  // statement, not a labeled break, so the / on the next line is
  // division continuing outer and the trailing // comment is
  // dropped. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'outer: while (x) {\nbreak /*c\n*/ outer\n/ 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a break split by a carriage return", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A \r is a line terminator: the break must end at the \r
  // boundary, so the / after it opens a regex. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'while (x) { break\r/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a labeled break split by a carriage return", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A \r between the statement and break, and another between
  // the label and the /, each run the line-end ASI blocks: the
  // labeled break still ends at the boundary and /[//]/ is a
  // regex. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'outer: while (x) { foo()\rbreak outer\r/[//]/.test(x); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a division after a class expression with a computed heritage expression leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // var C = class ... {} is a class expression, a value: the bracket
  // depth guard must not reclassify its body, so the / is division and
  // the trailing // comment is dropped. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var C = class extends bases[{}] {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a function declaration used as an if body", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A function declaration as the body of an if is in statement
  // position after the control header's ), so its closing } is
  // statement position and the / after it opens a regex, not
  // division. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (ready) function f() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a generator declaration used as an if body", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same statement position through the generator `*` site: a
  // generator declaration as an if body is a declaration, so the
  // / after its closing } opens a regex. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (ready) function* f() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a class declaration used as an if body", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A class declaration as the body of an if is in statement
  // position after the control header's ), so its closing } is
  // statement position and the / after it opens a regex. (Review
  // finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (ready) class C {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a var() inside a regex literal is pattern text, not a token use", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Regex interiors are blanked for the token scan: a var(--ms-...)
  // inside a regex pattern is not a CSS use, wherever the regex
  // appears. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    '/[//]var(--ms-no-such-token)/; var r = /var(--ms-no-such-token)/;\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a labeled function declaration", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A labeled function declaration is in statement position after
  // the label colon, so its closing } is statement position and the
  // / after it opens a regex, not division. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'label: function f() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a labeled async function declaration", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same statement position through `async`: the label colon still
  // marks the following function as a declaration. (Review finding
  // on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'label: async function f() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a labeled class declaration", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A labeled class declaration is in statement position after the
  // label colon, so its closing } is statement position and the /
  // after it opens a regex, not division. (Review finding on #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'label: class C {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a function expression as a ternary branch is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A ternary colon is not a label colon: the function after it is
  // an expression, so the / after its } is division and the trailing
  // // comment is still dropped. (Guard for the label-colon fix.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var y = cond ? a : function() {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a function expression as an object value is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // An object colon is not a label colon: the function after it is
  // an expression, so the / after the object } is division and the
  // trailing // comment is still dropped. (Guard for the label-colon
  // fix.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var o = { a: function() {} } / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a function expression after a brace-ending ternary branch is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The colon after {} in a ternary is not a label colon: the
  // closing } is a value, not a block, so the function after the
  // colon is an expression and the / after it is division. (Review
  // of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var y = cond ? {} : function() {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a function expression after a function-ending ternary branch is divided and a trailing // comment follows", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same guard through a function-expression first branch: its
  // closing } is a value, so the colon is a ternary colon, not a
  // label. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var y = cond ? function() {} : function() {} / 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a labeled function declaration following a block", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A label after a block-closing } is in statement position: the
  // } closed a block, so the following function is a declaration
  // and the / after its closing } opens a regex. (Review of #63.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'if (ready) {} label: function f() {} /[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A / cannot continue a var declarator, so ASI ends the
  // declaration at the line boundary and the / on the next line
  // opens a regex: the // inside /[//]/ is regex text, not a
  // line comment, and the var() after it is real code. The
  // line-end lookahead clears the declarator only because the
  // next line does not continue it. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration split by a carriage return", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same class as the \n split, with a \r between the declarator
  // and the /: a \r is a line terminator, so the line-end
  // lookahead runs and ASI ends the declaration. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\r/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration split across lines with a trailing space", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A trailing space flushes the declarator before the line end;
  // the declarator lookahead must still apply. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x \n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a let declaration split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same line-end ASI class as var: a / cannot continue a let
  // declarator, so the next line starts at statement position
  // and /[//]/ is a regex. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a let declaration split across lines with a trailing space", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A trailing space flushes the declarator before the line end;
  // the declarator lookahead must still apply. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x \n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a const declaration split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same line-end ASI class as var and let: a / cannot continue
  // a const declarator, so the next line starts at statement
  // position and /[//]/ is a regex. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'const x\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a const declaration split across lines with a trailing space", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A trailing space flushes the declarator before the line end;
  // the declarator lookahead must still apply. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'const x \n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a var declaration continued by an initializer on the next line leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Sanity: an initializer on the next line still scans as a
  // declaration and the trailing // comment is dropped.
  // (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\n= 5; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a var declaration continued by a next declarator on the next line leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Sanity: a second declarator on the next line still scans
  // as a declaration and the trailing // comment is dropped.
  // (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\n, y = 5; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a multi-declarator var declaration split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The second declarator y is a bare declarator too, so ASI
  // ends the declaration at the line boundary and /[//]/ is a
  // regex, not division. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a multi-declarator let declaration split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same as the var case: a comma declarator ends at the line
  // boundary by ASI and the next line's / opens a regex.
  // (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a multi-declarator const declaration split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same as the var and let cases for const. (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'const x, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a division after a plain identifier split across lines leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A plain identifier is a value, not a declarator: the /
  // on the next line is division continuing the expression,
  // not a regex, and the trailing // comment is dropped.
  // (Issue #65.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'x\n/ 2; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a var declaration with a call initializer split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The ( of f() belongs to the initializer, not the declaration
  // level: y after the top-level comma is still a bare declarator,
  // so ASI ends the declaration and /[//]/ opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = f(), y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration with a bracket initializer split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same class as the call initializer: [ ] must not drop the
  // declaration level, so y after the top-level comma is a
  // bare declarator and the / opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = [1, 2], y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration with an object initializer split across lines", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same class as the call and bracket initializers: { } must
  // not drop the declaration level, so y is a bare declarator
  // and the / opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = {a: 1}, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a comma expression after a var declaration ended by ASI leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // ASI ends `var x` at the line boundary: foo and bar are a
  // comma expression, not declarators, so bar must not be
  // marked bare and the / is division, not a regex opener.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\nfoo, bar\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a comma expression after a call-initializer var declaration ended by ASI leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same ASI end after an initializer value: the / is
  // division continuing the comma expression.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = f()\nfoo, bar\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a var declaration continued by a binary operator", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The + on the next line continues the initializer, so
  // the declaration is not ASI-ended: y after the comma
  // is still a bare declarator and the / opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = 5\n+ 1, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a unary expression following a var declaration", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A leading ! is unary, not a continuation of the initializer:
  // ASI ends `var x = 5`, so !foo, y is a comma expression
  // and the / is division, making the var() real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = 5\n!foo, y\n/ 2; el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex in a block after a var declaration in a closed block", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The closing } drops below the declaration depth, so
  // in_decl must not survive into the next block: foo,
  // bar is a comma expression and the / is division,
  // making the var() after it real code.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    '{ var x = 5 }\n{\nfoo, bar\n/ 2; el.style.color = "var(--ms-no-such-token)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by an initializer past a blank line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A blank line does not end the declaration: the =
  // after it still continues the bare declarator, so y
  // is a declarator and /[//]/ is a regex, not division.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\n\n= 5, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by a declarator past a comment-only line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A comment-only line does not end the declaration
  // either: the , after it still adds a declarator.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\n// comment\n, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued past a multi-line block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A block comment spanning lines is comment-only
  // material, not a continuation token and not ASI.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\n/* comment\nmore */\n= 5, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued past a block comment opened on the declarator line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The declarator line ends inside a block comment;
  // the lookahead must start in comment state.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x /* c\n*/\n= 5, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by a binary operator past a blank line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same blank-line skip for the initializer-value
  // lookahead: the + continues the initializer, so y
  // is still a bare declarator.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = 5\n\n+ 1, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a comma expression after a var declaration ended by ASI past a blank line leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Skipping the blank line must not keep the
  // declaration alive: foo, bar is a comma expression
  // and the / is division, so the // comment is dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x\n\nfoo, bar\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a var declarator flushed by a block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A /* comment flushes the declarator like whitespace
  // does, so decl_bare must be recorded there too: ASI
  // ends `var x` at the line boundary and /[//]/ is a
  // regex, not division.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x/*c*/\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a multi-declarator var declaration flushed by a block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same flush class for a comma declarator: y is a bare
  // declarator, so ASI ends the declaration and /[//]/
  // opens a regex.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x, y/*c*/\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a let declarator flushed by a block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same block-comment flush class for let.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x/*c*/\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a const declarator flushed by a block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same block-comment flush class for const.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'const x/*c*/\n/[//]/.test(x); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a var declaration continued by an initializer after a block comment flush leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Sanity: the block-comment flush records a bare
  // declarator, but the = on the next line still
  // continues the declaration.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x/*c*/\n= 5; el.style.color = "var(--ms-primary)"; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a var declaration whose keyword is flushed by a block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The keyword flush must arm in_decl, or the comma
  // declarator y is not marked bare and ASI does not
  // end the declaration before /[//]/.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var/*c*/ x, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a let declaration whose keyword is flushed by a block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same keyword-flush arming class for let.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let/*c*/ x, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a const declaration whose keyword is flushed by a block comment", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same keyword-flush arming class for const.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'const/*c*/ x, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration with a semicolon inside a function initializer", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The semicolon inside the function body must not clear the
  // outer declaration: y is still a declarator, so ASI ends the
  // declaration and /[//]/ is a regex, not division.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = function () { foo(); }, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a let declaration with a semicolon inside a nested paren initializer", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same nested-initializer class via parens: the semicolon inside
  // the call keeps the declaration open for the comma declarator.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'let x = foo(function () { bar(); }), y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a defined token follows a regex after a var declaration with a semicolon inside a function initializer", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Guard against a false verdict: only a defined token after the
  // regex keeps the gate green.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = function () { foo(); }, y\n/[//]/.test(y); el.style.color = "var(--ms-primary)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a semicolon at the declaration depths still ends the declaration", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The depth guard must not keep a finished declaration open:
  // after the top-level semicolon, foo, bar is a comma expression.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = 5; foo, bar\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a var declaration with a nested declaration in a function initializer", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A nested declaration (var z) inside the initializer must not
  // replace the outer declaration state: its semicolon ends only the
  // inner declaration, the outer state is restored, and y after the
  // top-level comma is still a bare declarator. ASI ends the
  // declaration at the line boundary and /[//]/ is a regex, not
  // division. (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = function () { var z; }, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a nested declaration ended by ASI at the line end", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The inner declaration var z ends at the line boundary (the next
  // line's ; cannot continue it): the line-end lookahead must restore
  // the outer declaration state, not drop it with the inner one, so
  // y is still a bare declarator and /[//]/ is a regex. (Review of
  // #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = function () { var z\n; }, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a nested declaration ended by the closing brace", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // ASI also ends var z at the } (no semicolon): the depth-drop on
  // the closing brace must restore the outer declaration state so
  // the comma declarator y is still armed and /[//]/ is a regex.
  // (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = function () { var z }, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after nested declarations at several depths", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Each nesting level saves and restores its own outer state: the
  // innermost semicolon ends only var c, and the comma declarators d
  // and e are still armed at their recorded depths, so /[//]/ is a
  // regex. (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var a = function () { var b = function () { var c; }, d; }, e\n/[//]/.test(e); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a nested declaration in a call initializer", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same nested-declaration class through a call initializer: the
  // parens and the function body both close back to the recorded
  // depths, so y is a bare declarator and /[//]/ is a regex.
  // (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = foo(function () { var z; }), y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a defined token follows a regex after a nested declaration in a function initializer", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Guard against a false verdict: the restored declaration state
  // must not keep scanning past the declaration end; only a defined
  // token keeps the gate green. (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = function () { var z; }, y\n/[//]/.test(y); el.style.color = "var(--ms-primary)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a comma expression after an ASI-ended nested declaration leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The inner declaration ends at its semicolon and the outer
  // declaration at the semicolon after the function body: foo, bar
  // is a comma expression, the / is division, and the trailing //
  // comment is dropped. (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = function () { var z; }; foo, bar\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a nested declaration inside an outer function", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // The outer declaration is recorded at bdepth 1 (inside f), so
  // restoring it from the declaration stack must read the slot
  // before decrementing decl_sp: reading after the decrement would
  // restore the unset slot 0 and y would not be a bare declarator,
  // so /[//]/ would be misread as division. (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'function f() { var x = function () { var z; }, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)"; }\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by instanceof on the next line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // instanceof continues the initializer, so the declaration is
  // still open and y after the comma is a declarator: ASI ends
  // the declaration at the next line boundary and /[//]/ is a
  // regex, not division. The identifier-starting lookahead must
  // not clear in_decl before the instanceof word check runs.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\ninstanceof B, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by in on the next line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // in continues the initializer, so the declaration is still
  // open and y after the comma is a declarator: ASI ends the
  // declaration at the next line boundary and /[//]/ is a regex,
  // not division. The identifier-starting lookahead must not
  // clear in_decl before the in word check runs.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\nin B, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by of on the next line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // of continues the initializer, so the declaration is still
  // open and y after the comma is a declarator: ASI ends the
  // declaration at the next line boundary and /[//]/ is a regex,
  // not division. The identifier-starting lookahead must not
  // clear in_decl before the of word check runs.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\nof B, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("passes when a comma expression after a var declaration ended by ASI before an instanceof-prefixed identifier leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // instanceofX is an identifier, not the instanceof operator: the
  // word scan must include digits and letters so it does not match
  // the instanceof continuation. ASI ends the declaration.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\ninstanceofX, y\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a comma expression after a var declaration ended by ASI before a plain identifier leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A plain identifier cannot continue the initializer, so ASI
  // ends the declaration: foo, y is a comma expression and the
  // / is division, so the // comment is dropped.
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\nfoo, y\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a comma expression after a var declaration ended by ASI before ++ leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Postfix ++ cannot cross a line terminator, so a leading ++
  // is a prefix operator on a new statement: ASI ends the
  // declaration and ++foo, y is a comma expression, the / is
  // division, and the // comment is dropped. (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\n++foo, y\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a comma expression after a var declaration ended by ASI before -- leaves a trailing // comment dropped", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // Same as the ++ case: a leading -- is a prefix operator, so
  // ASI ends the declaration. (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\n--foo, y\n/ 2; // var(--ms-no-such-token)\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when a division after a var declaration ended by ASI before ++ does not read a regex", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // With ASI before ++foo, y is not a declarator: the / on the
  // next line is division, so the // inside the brackets starts
  // a comment and the token in it is not reported.
  // (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\n++foo, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when an undefined token follows a regex after a var declaration continued by a binary + on the next line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A single + continues the initializer, so the declaration
  // is still open and y after the comma is a declarator: the
  // ++/-- exception must not end it for a binary operator.
  // (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\n+ foo, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by a space-separated + + on the next line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // A space separates the binary + from the unary +, so this
  // is not the ++ token and the initializer continues.
  // (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\n+ +foo, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});

t("fails when an undefined token follows a regex after a var declaration continued by += on the next line", () => {
  const root = makeRepoCopy("ms-validate-extraction-");
  // += is a compound-assignment continuation, not ++/--.
  // (Review of #67.)
  fs.writeFileSync(
    path.join(root, "design/extra.js"),
    'var x = a\n+= 1, y\n/[//]/.test(y); el.style.color = "var(--ms-no-such-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-token \(design\/extra\.js:\d+\)/);
});
