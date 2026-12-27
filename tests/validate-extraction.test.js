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
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const REPO = path.join(__dirname, "..");

// True inside a fixture copy: its validate.sh is running this suite, and
// spawning validate.sh from here would recurse. The real suite never sets it.
const IN_FIXTURE = Boolean(process.env.MS_UI_NAMESPACING_FIXTURE);
const t = IN_FIXTURE ? test.skip : test;

// Copy the repository (minus .git) into a fresh temp dir; return its root.
function makeRepoCopy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ms-validate-extraction-"));
  fs.cpSync(REPO, root, {
    recursive: true,
    filter: (src) => path.basename(src) !== ".git",
  });
  return root;
}

// Run the copy's validate.sh; return {status, output} with stdout+stderr.
function runValidate(root) {
  const result = spawnSync("bash", ["scripts/validate.sh"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, MS_UI_NAMESPACING_FIXTURE: "1" },
  });
  return {
    status: result.status,
    output: (result.stdout || "") + (result.stderr || ""),
  };
}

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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
  // Split an existing token reference across lines and point it at an
  // undefined token: a line-based extraction cannot see the reference.
  mutate(root, PAGE, "var(--ms-border)", "var(\n        --ms-no-such-token\n      )");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token \(reference\/index\.html:\d+\)/);
});

t("fails explicitly when a var() name cannot be extracted", () => {
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
  // ../design/tokens.css.missing carries the expected path as a substring but
  // is not the shipped stylesheet, so it must not count as loading it.
  mutate(root, PAGE, 'href="../design/tokens.css"', 'href="../design/tokens.css.missing"');
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference page does not load design\/tokens\.css/);
});

t("fails when a stylesheet link does not carry rel=stylesheet", () => {
  const root = makeRepoCopy();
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

t("fails when an undefined class follows a <!-- inside an attribute value", () => {
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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
  const root = makeRepoCopy();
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

t("passes a clean repo", () => {
  const root = makeRepoCopy();
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined in tokens\.css/);
  assert.match(output, /ok: all ms-\* classes used in the reference page are defined/);
  assert.match(output, /ok: reference page loads the shipped assets/);
});