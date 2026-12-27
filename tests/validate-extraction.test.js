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

t("passes a clean repo", () => {
  const root = makeRepoCopy();
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined in tokens\.css/);
  assert.match(output, /ok: all ms-\* classes used in the reference page are defined/);
  assert.match(output, /ok: reference page loads the shipped assets/);
});