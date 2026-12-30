"use strict";

// Regression tests for the ms- namespacing check in scripts/validate.sh
// (misospace/ui#17), plus the design-file discovery for checks 4-5
// (misospace/ui#57): both gates must scan every file under design/ instead
// of a hard-coded pair, and only design/tokens.css may carry the ':root'
// theme scope.
//
// The check must reject element selectors, universal/global resets, unscoped
// comma-separated branches, ':root' outside tokens.css, and custom properties
// that are not prefixed --ms- — including inside @media blocks and with
// escaped or non-ASCII names — and must pass the shipped design assets as
// they are. Each case runs the real scripts/validate.sh against a temporary
// copy of the repository with one mutation, so the tests exercise the actual
// CI gate rather than a reimplementation of the check.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 12); MS_UI_NAMESPACING_FIXTURE
// tells the copy's namespacing tests to stand down so they do not spawn
// validate.sh again.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeRepoCopy, runValidate } = require("./helpers");

// True inside a fixture copy: its validate.sh is running this suite, and
// spawning validate.sh from here would recurse. The real suite never sets it.
const IN_FIXTURE = Boolean(process.env.MS_UI_NAMESPACING_FIXTURE);
const t = IN_FIXTURE ? test.skip : test;

// Append text to a design file inside the copy.
function mutateDesign(root, file, text) {
  fs.appendFileSync(path.join(root, "design", file), text);
}

t("passes the shipped design assets unchanged", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /namespaced/);
  assert.match(output, /All checks passed\./);
});

t("rejects an element selector in primitives.css", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\nbutton { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/primitives\.css:\d+: selector "button" is not scoped under an ms- class/
  );
});

t("rejects a universal-selector global reset", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n* { box-sizing: border-box; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "\*" is not scoped under an ms- class/);
});

t("rejects an unscoped branch in a comma-separated selector list", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n.ms-btn, button { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "button" is not scoped under an ms- class/);
});

t("rejects an unscoped branch in a multi-line comma-separated selector list", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n.ms-btn,\nbutton { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "button" is not scoped under an ms- class/);
});

t("passes an ms- class comma-separated list across lines", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n.ms-btn,\n.ms-input { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /All checks passed\./);
});

t("passes scoped descendant selectors under an ms- class", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n.ms-table thead tr { text-align: left; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /All checks passed\./);
});

t("rejects an unprefixed custom property in tokens.css", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "tokens.css");
  const css = fs.readFileSync(file, "utf8");
  const mutated = css.replace(":root {\n", ":root {\n  --rogue-token: red;\n");
  assert.notEqual(mutated, css, "the :root block was not found in tokens.css");
  fs.writeFileSync(file, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/tokens\.css:\d+: custom property --rogue-token is not prefixed --ms-/
  );
});

t("rejects an escaped custom property name in tokens.css", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "tokens.css");
  const css = fs.readFileSync(file, "utf8");
  const mutated = css.replace(":root {\n", ":root {\n  --\\72 rogue-token: red;\n");
  assert.notEqual(mutated, css, "the :root block was not found in tokens.css");
  fs.writeFileSync(file, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/tokens\.css:\d+: custom property --\\72 rogue-token is not prefixed --ms-/
  );
});

t("rejects a non-ASCII custom property name in tokens.css", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "tokens.css");
  const css = fs.readFileSync(file, "utf8");
  const mutated = css.replace(":root {\n", ":root {\n  --rogue-ünicode: red;\n");
  assert.notEqual(mutated, css, "the :root block was not found in tokens.css");
  fs.writeFileSync(file, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/tokens\.css:\d+: custom property --rogue-ünicode is not prefixed --ms-/
  );
});

t("passes an escaped --ms- custom property in tokens.css", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "tokens.css");
  const css = fs.readFileSync(file, "utf8");
  // \6d is the CSS escape for 'm', so the decoded name is --ms-compliant.
  const mutated = css.replace(":root {\n", ":root {\n  --\\6d s-compliant: blue;\n");
  assert.notEqual(mutated, css, "the :root block was not found in tokens.css");
  fs.writeFileSync(file, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /All checks passed\./);
});

t("rejects a violation inside an @media block", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "primitives.css");
  const css = fs.readFileSync(file, "utf8");
  const marker = "@media (prefers-reduced-motion: reduce) {";
  assert.ok(css.includes(marker), "the reduced-motion block was not found");
  fs.writeFileSync(file, css.replace(marker, `${marker}\n  button { color: red; }`));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "button" is not scoped under an ms- class/);
});

t("reports a file-absolute line number for a violation inside an @media block", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "primitives.css");
  const css = fs.readFileSync(file, "utf8");
  const appended = "\n@media (prefers-reduced-motion: reduce) {\n  button { color: red; }\n}\n";
  fs.writeFileSync(file, css + appended);
  const expectedLine =
    (css + appended).split("\n").findIndex((line) => line.includes("button { color: red;")) + 1;
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    new RegExp(
      `design/primitives\\.css:${expectedLine}: selector "button" is not scoped under an ms- class`
    )
  );
});

t("reports each selector branch at its own line in a multi-line list", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "primitives.css");
  const css = fs.readFileSync(file, "utf8");
  const appended = "\nbutton,\nulink { color: red; }\n";
  fs.writeFileSync(file, css + appended);
  const lines = (css + appended).split("\n");
  const buttonLine = lines.findIndex((line) => line === "button,") + 1;
  const ulinkLine = lines.findIndex((line) => line.startsWith("ulink")) + 1;
  assert.notEqual(buttonLine, ulinkLine, "the fixture needs the branches on separate lines");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    new RegExp(
      `design/primitives\\.css:${buttonLine}: selector "button" is not scoped under an ms- class`
    )
  );
  assert.match(
    output,
    new RegExp(
      `design/primitives\\.css:${ulinkLine}: selector "ulink" is not scoped under an ms- class`
    )
  );
});

t("reports each selector branch at its own line inside a nested block", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "primitives.css");
  const css = fs.readFileSync(file, "utf8");
  const appended =
    "\n@media (prefers-reduced-motion: reduce) {\n  button,\n  .ms-btn { color: red; }\n}\n";
  fs.writeFileSync(file, css + appended);
  const buttonLine =
    (css + appended).split("\n").findIndex((line) => line.trim() === "button,") + 1;
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    new RegExp(
      `design/primitives\\.css:${buttonLine}: selector "button" is not scoped under an ms- class`
    )
  );
});

t("rejects an unscoped selector hidden behind a /* inside a CSS string", () => {
  const root = makeRepoCopy("ms-namespacing-");
  // The /* in content: "/*" is string content, not a comment opener. A
  // stripper that is not string-aware reads it as a comment and swallows the
  // unscoped selector below — the trailing comment's */ closes the false
  // comment, so the namespacing check would pass silently. The string-aware
  // stripper keeps the selector in view. (misospace/ui#53 review finding.)
  mutateDesign(
    root,
    "primitives.css",
    '\n.ms-string-test { content: "/*"; }\n.unscoped-after-string { color: red; }\n/* real comment */\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /selector "\.unscoped-after-string" is not scoped under an ms- class/
  );
});

t("rejects a rule hidden behind a statement at-rule", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n@layer base;\nbutton { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector "button" is not scoped under an ms- class/);
});

t("rejects the :root theme scope in primitives.css", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n:root { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /selector ":root" is not scoped under an ms- class/);
});

t("does not flag selectors or custom properties inside comments", () => {
  const root = makeRepoCopy("ms-namespacing-");
  mutateDesign(root, "primitives.css", "\n/* button { color: red; } --rogue-token: red; */\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /All checks passed\./);
});

t("keeps reported line numbers accurate across a multi-line comment", () => {
  const root = makeRepoCopy("ms-namespacing-");
  const file = path.join(root, "design", "primitives.css");
  const css = fs.readFileSync(file, "utf8");
  const appended = "\n/*\n * spans\n * several lines\n */\nbutton { color: red; }\n";
  fs.writeFileSync(file, css + appended);
  const expectedLine =
    (css + appended).split("\n").findIndex((line) => line.startsWith("button {")) + 1;
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    new RegExp(
      `design/primitives\\.css:${expectedLine}: selector "button" is not scoped under an ms- class`
    )
  );
});

// Discovery (misospace/ui#57): checks 4-5 must gate every design file, not
// just the hard-coded tokens.css/primitives.css pair. The self-containment
// (check 4) cases live here because this file's harness already runs the
// real validate.sh against a mutated repo copy.

t("rejects @import in a new design CSS file", () => {
  const root = makeRepoCopy("ms-namespacing-");
  fs.writeFileSync(path.join(root, "design", "extra.css"), '\n@import "other.css";\n');
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: design assets reference external resources/);
});

t("rejects url() in a new design CSS file", () => {
  const root = makeRepoCopy("ms-namespacing-");
  fs.writeFileSync(
    path.join(root, "design", "extra.css"),
    "\n.ms-card { background: url(x.png); }\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: design assets reference external resources/);
});

t("rejects an http(s) URL in a new design CSS file", () => {
  const root = makeRepoCopy("ms-namespacing-");
  fs.writeFileSync(
    path.join(root, "design", "extra.css"),
    "\n/* docs: https://example.com/icons */\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: design assets reference external resources/);
});

t("rejects an unscoped selector in a new design CSS file", () => {
  const root = makeRepoCopy("ms-namespacing-");
  fs.writeFileSync(path.join(root, "design", "extra.css"), "\nbutton { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/extra\.css:\d+: selector "button" is not scoped under an ms- class/
  );
});

t("rejects an unprefixed custom property in a new design CSS file", () => {
  const root = makeRepoCopy("ms-namespacing-");
  fs.writeFileSync(
    path.join(root, "design", "extra.css"),
    "\n.ms-card { --rogue-token: red; }\n"
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/extra\.css:\d+: custom property --rogue-token is not prefixed --ms-/
  );
});

t("rejects the :root theme scope in a new design CSS file", () => {
  const root = makeRepoCopy("ms-namespacing-");
  fs.writeFileSync(path.join(root, "design", "extra.css"), "\n:root { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/extra\.css:\d+: selector ":root" is not scoped under an ms- class/
  );
});

t("passes a scoped new design CSS file", () => {
  const root = makeRepoCopy("ms-namespacing-");
  fs.writeFileSync(path.join(root, "design", "extra.css"), "\n.ms-card { color: red; }\n");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /All checks passed\./);
});

// The scan fails closed on a discovered file it cannot read: scanning it
// empty would let a violating file through. Skipped under root, where a
// 0o000 file is still readable.
t(
  "rejects an unreadable new design CSS file",
  { skip: typeof process.geteuid === "function" && process.geteuid() === 0 },
  () => {
    const root = makeRepoCopy("ms-namespacing-");
    const file = path.join(root, "design", "extra.css");
    fs.writeFileSync(file, "\n.ms-card { color: red; }\n");
    fs.chmodSync(file, 0o000);
    const { status, output } = runValidate(root);
    assert.equal(status, 1, output);
    assert.match(
      output,
      /FAIL: design CSS breaks the ms- namespacing contract:\ndesign\/extra\.css:0: cannot read the file/
    );
  }
);
