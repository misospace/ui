"use strict";

// Regression tests for the shell version label check in scripts/validate.sh
// (misospace/ui#47): the ms-shell-meta version labels in reference/index.html
// must read v<version.txt>, so a release bump that misses the labels fails the
// CI gate instead of shipping a stale page. Each case runs the real
// scripts/validate.sh against a temporary copy of the repository with one
// mutation, so the tests exercise the actual CI gate rather than a
// reimplementation of the check.
//
// The expected version and the label markup are derived from each copy, not
// pinned here: a release bump that updates version.txt, the manifest, and
// both page labels together must not break these tests.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 12); MS_UI_NAMESPACING_FIXTURE
// tells the copy's namespacing, fallback, and version-label tests to stand
// down so they do not spawn validate.sh again.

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

// One version-label element as it exists in the page: any element whose class
// list carries the ms-shell-meta token with plain-text content. Structural,
// not pinned to one version or attribute order, so the fixture survives a
// release bump.
const LABEL_RE =
  /<[a-zA-Z][a-zA-Z0-9]*[^>]*\bclass="[^"]*\bms-shell-meta\b[^"]*"[^>]*>[^<]*<\/[a-zA-Z][a-zA-Z0-9]*>/g;

// Copy the repository (minus .git) into a fresh temp dir; return its root.
function makeRepoCopy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ms-shell-version-"));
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
    env: {
      ...process.env,
      MS_UI_NAMESPACING_FIXTURE: "1",
    },
  });
  return {
    status: result.status,
    output: (result.stdout || "") + (result.stderr || ""),
  };
}

// The version every label must read, from the copy's own version.txt.
function expectedLabel(root) {
  return "v" + fs.readFileSync(path.join(root, "version.txt"), "utf8").trim();
}

// The page and its version-label elements, as the copy ships them.
function readPage(root) {
  const file = path.join(root, "reference/index.html");
  const html = fs.readFileSync(file, "utf8");
  const labels = html.match(LABEL_RE) || [];
  assert.ok(labels.length >= 1, "fixture assumes the page ships version labels");
  return { file, html, labels };
}

// A copy of `label` whose text content is `text`.
function withText(label, text) {
  return label.replace(
    /(<[a-zA-Z][a-zA-Z0-9]*[^>]*>)[^<]*(<\/[a-zA-Z][a-zA-Z0-9]*>)/,
    (_match, openTag, closeTag) => openTag + text + closeTag
  );
}

t("fails when a shell version label does not match version.txt", () => {
  const root = makeRepoCopy();
  const { file, html, labels } = readPage(root);
  const expected = expectedLabel(root);
  fs.writeFileSync(file, html.replace(labels[0], () => withText(labels[0], "v9.9.9")));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.ok(
    output.includes(
      `FAIL: reference page shell version label(s) do not match version.txt (expected ${expected})`
    ),
    output
  );
  assert.ok(output.includes("v9.9.9"), output);
});

t("fails when the page carries no shell version label", () => {
  const root = makeRepoCopy();
  const { file, html, labels } = readPage(root);
  let mutated = html;
  for (const label of labels) {
    mutated = mutated.replace(label, () => "");
  }
  fs.writeFileSync(file, mutated);
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: reference\/index\.html has no ms-shell-meta version label/);
});

t("fails when a shell version label is blanked out", () => {
  const root = makeRepoCopy();
  const { file, html, labels } = readPage(root);
  const expected = expectedLabel(root);
  fs.writeFileSync(file, html.replace(labels[0], () => withText(labels[0], "")));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.ok(output.includes(`(expected ${expected})`), output);
});

t("fails when a label gains another attribute and keeps a stale version", () => {
  const root = makeRepoCopy();
  const { file, html, labels } = readPage(root);
  const expected = expectedLabel(root);
  // An extra attribute on the opening tag plus a stale version: the check
  // must still see the label and fail on it, not skip unrecognized markup.
  const mutated = withText(labels[0], "v9.9.9").replace(">", ' data-note="stale">');
  fs.writeFileSync(file, html.replace(labels[0], () => mutated));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.ok(
    output.includes(`FAIL: reference page shell version label(s) do not match version.txt (expected ${expected})`),
    output
  );
  assert.ok(output.includes("v9.9.9"), output);
});

t("fails when a label is split across lines and keeps a stale version", () => {
  const root = makeRepoCopy();
  const { file, html, labels } = readPage(root);
  const expected = expectedLabel(root);
  // Break the opening tag across lines (adding an attribute while there)
  // with a stale version in the text: the check must still see the label.
  const label = labels[0];
  const opening = label.slice(0, label.indexOf(">"));
  const closing = label.slice(label.lastIndexOf("<"));
  const split = opening + '\n  data-note="stale"\n>v9.9.9' + closing;
  fs.writeFileSync(file, html.replace(label, () => split));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.ok(
    output.includes(`FAIL: reference page shell version label(s) do not match version.txt (expected ${expected})`),
    output
  );
  assert.ok(output.includes("v9.9.9"), output);
});

t("fails explicitly when label markup is not recognizable", () => {
  const root = makeRepoCopy();
  const { file, html, labels } = readPage(root);
  const expected = expectedLabel(root);
  // Drop the close tag: the element carries the label class but has no
  // readable version content, so the check must fail loudly instead of
  // skipping it while the other label still matches.
  const unclosed = labels[0].replace(/<\/[a-zA-Z0-9-]*>$/, "");
  fs.writeFileSync(file, html.replace(labels[0], () => unclosed));
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.ok(
    output.includes(
      `FAIL: reference page has ms-shell-meta label markup the version check cannot verify (expected ${expected})`
    ),
    output
  );
});

t("fails when a stale version label sits inside a <script.widget> element", () => {
  const root = makeRepoCopy();
  const { file, html } = readPage(root);
  const expected = expectedLabel(root);
  // "script.widget" is not the raw-text element script, so the label
  // inside it is markup and its stale version must fail the check
  // instead of being skipped as script text.
  fs.writeFileSync(
    file,
    html + '\n<script.widget><span class="ms-shell-meta">v9.9.9</span></script.widget>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.ok(
    output.includes(
      `FAIL: reference page shell version label(s) do not match version.txt (expected ${expected})`
    ),
    output
  );
  assert.ok(output.includes("v9.9.9"), output);
});

t("fails when a stale version label sits inside a <style.widget> element", () => {
  const root = makeRepoCopy();
  const { file, html } = readPage(root);
  const expected = expectedLabel(root);
  // "style.widget" is not the raw-text element style, so the label
  // inside it is markup and its stale version must fail the check.
  fs.writeFileSync(
    file,
    html + '\n<style.widget><span class="ms-shell-meta">v9.9.9</span></style.widget>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.ok(
    output.includes(
      `FAIL: reference page shell version label(s) do not match version.txt (expected ${expected})`
    ),
    output
  );
  assert.ok(output.includes("v9.9.9"), output);
});

t("passes a clean repo", () => {
  const root = makeRepoCopy();
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: reference page shell version labels match version\.txt/);
});
