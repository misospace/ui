"use strict";

// Regression tests for the string-aware var() scan in scripts/validate.sh
// check 6 (misospace/ui#54): a var() inside a quoted CSS string in a CSS
// file under design/ is string content, not a token use. Each case runs
// the real scripts/validate.sh against a temporary copy of the repository.
//
// Hermetic: no network, no dependencies beyond node:test. The copy's
// validate.sh runs the test suite itself (check 12); MS_UI_NAMESPACING_FIXTURE
// tells the copy's token-string tests to stand down so they do not spawn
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

function append(root, rel, text) {
  fs.appendFileSync(path.join(root, rel), text);
}

t("passes when a var() inside a quoted CSS string names an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A var() inside a "..." or '...' string is string content, not a use.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)";\n  content: \'var(--ms-no-such-token)\';\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("passes when an escaped quote inside a string precedes a var() in the string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // An escaped quote does not close the string, so the var() text after it
  // is still string content.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "a \\" var(--ms-no-such-token)";\n  content: \'a \\\' var(--ms-no-such-token)\';\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("fails when a real undefined token follows a string naming an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // Skipping the string must not swallow the real var() after it. The real
  // use carries a distinct name so the verdict proves the real use, not
  // the string, was detected.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-no-such-token)";\n  color: var(--ms-no-such-token-after-string);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-token-after-string/);
});

t("fails when a var() follows an unescaped newline inside a string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // An unescaped newline ends the string (bad-string), so the var() on
  // the following line is a real use, not string content.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-string-content)\n    var(--ms-real-after-newline)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-newline/);
});

t("fails when a var() follows an unescaped form feed inside a string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A form feed is a CSS newline, so it ends the string (bad-string)
  // just like LF; the var() after it is a real use, not string content.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-string-content)\f    var(--ms-real-after-form-feed)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-form-feed/);
});

t("fails when a var() follows an unescaped carriage return inside a string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A carriage return is a CSS newline, so it ends the string
  // (bad-string) just like LF; the var() after it is a real use.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-string-content)\r    var(--ms-real-after-carriage-return)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-carriage-return/);
});

t("passes when a backslash-CRLF continuation keeps a var() inside the string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A backslash-newline continuation keeps the string open, and
  // backslash-CRLF is a single continuation: the var() after it is
  // still string content, not a use.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "a\\\r\nvar(--ms-still-in-string-after-escaped-crlf)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a real var() follows a string closed after a backslash-CRLF continuation", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The continuation keeps the string open through the CRLF, but the
  // closing quote still closes it: the var() after that quote is a
  // real use, not string content.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "a\\\r\nvar(--ms-still-in-string-after-escaped-crlf)";\n  color: var(--ms-real-after-escaped-crlf-string);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-escaped-crlf-string/);
  assert.doesNotMatch(output, /--ms-still-in-string-after-escaped-crlf/);
});

t("fails when a var() follows an unescaped CRLF inside a string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // CRLF is a single CSS newline, so it ends the string (bad-string)
  // just like LF alone; the var() after it is a real use.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "var(--ms-string-content)\r\n    var(--ms-real-after-crlf)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-crlf/);
});

t("passes when backslash-CR and backslash-FF continuations keep var()s inside strings", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A backslash before a CR or FF is likewise a line continuation
  // that keeps the string open.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: "a\\\rvar(--ms-still-in-string-after-escaped-cr)";\n  content: "a\\\fvar(--ms-still-in-string-after-escaped-ff)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a quote inside a comment does not swallow a real var()", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A quote inside a /* */ comment opens no string; the real var() on the
  // next line must still be detected.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  /* " */\n  color: var(--ms-real-after-comment-quote);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-real-after-comment-quote/);
});

t("fails when a var() inside a design/*.js string names an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // JS strings are not stripped: a JS string can carry CSS the browser
  // applies, so the scan stays raw outside CSS files.
  append(
    root,
    "design/theme.js",
    '\nconst _ms_test_string = "var(--ms-js-string-token)";\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-js-string-token/);
});

t("fails when an escaped quote outside a string precedes a real undefined var on the same line", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A backslash outside a string consumes the next character, so \" opens
  // no string and the var() after it is a real use, not string content.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: \\" var(--ms-no-such-after-escaped-quote-outside);\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-escaped-quote-outside/);
});

t("passes when an escaped backslash outside a string precedes a string naming an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // \\ consumes both backslashes, so the quote after them still opens a
  // string and the var() inside it is string content, not a use.
  append(
    root,
    "design/primitives.css",
    '\n.ms-extraction-test {\n  content: \\\\ "var(--ms-no-such-after-double-backslash)";\n}\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("passes when a var() inside a CSS string in a reference <style> block names an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // <style> blocks in reference/*.html are scanned string-aware, like
  // design/*.css, so a var() inside a quoted string is not a use.
  append(
    root,
    "reference/index.html",
    '\n<style type="text/css">\n.ms-extraction-test { content: "var(--ms-no-such-in-style-string)"; }\n</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a real undefined token appears outside a string in a reference <style> block", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // Tag matching is case-insensitive; a var() outside a string in a
  // <style> block is a real use.
  append(
    root,
    "reference/index.html",
    '\n<STYLE>\n.ms-extraction-test { color: var(--ms-no-such-in-style); }\n</STYLE>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-in-style/);
});

t("passes when an escaped quote inside a reference <style> string precedes a var() in the string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // An escaped quote does not close the string inside <style> either, so
  // the var() after it is still string content.
  append(
    root,
    "reference/index.html",
    '\n<style>\n.ms-extraction-test { content: "a \\" var(--ms-no-such-escaped-in-style)"; }\n</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a var() appears in reference HTML outside a <style> block", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // Non-<style> reference content stays raw (fail-closed), including
  // <script> contents: only <style> blocks get the string-aware scan.
  append(
    root,
    "reference/index.html",
    '\n<script>const _ms_test = "var(--ms-no-such-in-script)";</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-in-script/);
});

t("passes when a split opening <style> tag contains a CSS string naming an undefined token", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The > is on the next line, so the opening tag spans lines; the awk
  // pass reads the whole file, enters <style>, and strips the string.
  append(
    root,
    "reference/index.html",
    '\n<style\n>\n.ms-extraction-test { content: "var(--ms-no-such-split-open-string)"; }\n</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a split closing </style> tag is followed by a var() in a script", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The > of </style is on the next line; if the close is missed,
  // in_style stays on and the script var() inside a string would be
  // CSS-stripped (fail-open). It must stay raw and be named.
  append(
    root,
    "reference/index.html",
    '\n<style>\n.ms-extraction-test { content: "var(--ms-no-such-before-split-close)"; }\n</style\n>\n<script>const _ms_test = "var(--ms-no-such-after-split-close)";</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-split-close/);
});

t("fails when a split opening <style> tag contains a real undefined var outside a string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // Entering <style> across the split tag must not swallow a real use:
  // the var() outside a string is still detected.
  append(
    root,
    "reference/index.html",
    '\n<style\n>\n.ms-extraction-test { color: var(--ms-no-such-split-open-real); }\n</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-split-open-real/);
});

t("fails when a <style> inside an HTML comment precedes a var() in a script string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The <style> sits inside <!-- -->, so it opens no style block; the
  // following <script> content stays raw and its var() is a real use.
  append(
    root,
    "reference/index.html",
    '\n<!-- <style> -->\n<script>const css = "color: var(--ms-no-such-after-commented-style)";</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-commented-style/);
});

t("fails when a <style> inside a quoted attribute precedes a var() in a script string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The <style> sits inside a quoted attribute value, not markup, so it
  // opens no style block; the following <script> content stays raw.
  append(
    root,
    "reference/index.html",
    '\n<div title="<style>">\n<script>const css = "color: var(--ms-no-such-after-attr-style)";</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-attr-style/);
});

t("fails when a <style> inside plaintext precedes a var() in a script string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // plaintext is HTML raw text: a <style> inside it opens no style block,
  // so the following script content stays raw and its var() is a real use.
  append(
    root,
    "reference/index.html",
    '\n<plaintext><style>.ms-x{content:"var(--ms-no-such-in-plaintext)"}</style>\n<script>const css = "color: var(--ms-no-such-after-plaintext)";</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-in-plaintext/);
  assert.match(output, /--ms-no-such-after-plaintext/);
});

t("fails when a <style> inside noscript precedes a var() in a script string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // noscript content is raw text when scripting is enabled, so a <style>
  // inside it opens no style block and the following script stays raw.
  append(
    root,
    "reference/index.html",
    '\n<noscript><style>.ms-x{content:"var(--ms-no-such-in-noscript)"}</style></noscript>\n<script>const css = "color: var(--ms-no-such-after-noscript)";</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-in-noscript/);
  assert.match(output, /--ms-no-such-after-noscript/);
});

t("fails when a <style> literal inside a script string precedes a var() in the script", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // <script> content is raw text: a "<style>" string inside it opens no
  // style block, so the var() in the same script stays raw.
  append(
    root,
    "reference/index.html",
    '\n<script>const tag = "<style>"; const css = "color: var(--ms-no-such-after-script-literal)";</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-script-literal/);
});

t("fails when a </style> inside a CSS string closes the style block before a script var()", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A style element is HTML raw text: the browser closes it at
  // </style> even inside a CSS string, so the following script is
  // raw text and its var() is a real use, not string content.
  append(
    root,
    "reference/index.html",
    '\n<style>.ms-x{content:"</style><script>const css = \'var(--ms-no-such-after-string-close)\'</script>";}</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-string-close/);
});

t("fails when a </style> inside a CSS comment closes the style block before a script var()", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The same raw-text rule applies inside a /* */ comment: </style>
  // ends the style element, so the following script stays raw.
  append(
    root,
    "reference/index.html",
    '\n<style>/* </style> */<script>const css = \'var(--ms-no-such-after-comment-close)\'</script></style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-comment-close/);
});

t("fails when a backslash before a </style> inside a CSS string closes the style block", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // HTML raw-text parsing ignores the backslash, so \< opens a
  // </style> end tag even inside a CSS string.
  append(
    root,
    "reference/index.html",
    '\n<style>.ms-x{content:"\\</style><script>const css = \'var(--ms-no-such-after-backslash-close)\'</script>";}</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-backslash-close/);
});

t("fails when a backslash before a </style> outside a CSS string closes the style block", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The backslash-outside-a-string rule likewise does not hide a
  // </style> from HTML raw-text parsing.
  append(
    root,
    "reference/index.html",
    '\n<style>.ms-x{content:\\</style><script>const css = \'var(--ms-no-such-after-outside-backslash-close)\'</script>}</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-outside-backslash-close/);
});

t("fails when a var() follows a </style> inside a CSS string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // After the </style> inside the string, the rest of the line is
  // HTML, not CSS, so the var() is raw text and a real use.
  append(
    root,
    "reference/index.html",
    '\n<style>\n.ms-extraction-test { content: "</style> var(--ms-no-such-after-close-in-string)"; }\n</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-after-close-in-string/);
});

// A per-file scan that cannot read its file must fail the check, not
// pass as a file with no token uses. Skipped under root, where a 0o000
// file is still readable. (design/*.css is covered earlier by check 5,
// which also fails closed on an unreadable file.)
const SKIP_UNREADABLE = {
  skip: typeof process.geteuid === "function" && process.geteuid() === 0,
};

t(
  "fails when a reference HTML file cannot be read",
  SKIP_UNREADABLE,
  () => {
    const root = makeRepoCopy("ms-validate-token-strings-");
    const file = path.join(root, "reference", "extra.html");
    fs.writeFileSync(file, '\n<style>.ms-x{color:var(--ms-unreadable-html)}</style>\n');
    fs.chmodSync(file, 0o000);
    const { status, output } = runValidate(root);
    assert.equal(status, 1, output);
    assert.match(output, /FAIL: cannot scan reference\/extra\.html for --ms-\* token uses/);
  }
);

t(
  "fails when a reference non-HTML file cannot be read",
  SKIP_UNREADABLE,
  () => {
    const root = makeRepoCopy("ms-validate-token-strings-");
    const file = path.join(root, "reference", "extra.txt");
    fs.writeFileSync(file, "\ncolor: var(--ms-unreadable-reference-text);\n");
    fs.chmodSync(file, 0o000);
    const { status, output } = runValidate(root);
    assert.equal(status, 1, output);
    assert.match(output, /FAIL: cannot scan reference\/extra\.txt for --ms-\* token uses/);
  }
);

t(
  "fails when a design non-CSS file cannot be read",
  SKIP_UNREADABLE,
  () => {
    const root = makeRepoCopy("ms-validate-token-strings-");
    const file = path.join(root, "design", "extra.js");
    fs.writeFileSync(file, '\nconst _ms_test = "var(--ms-unreadable-design-js)";\n');
    fs.chmodSync(file, 0o000);
    const { status, output } = runValidate(root);
    assert.equal(status, 1, output);
    assert.match(output, /FAIL: cannot scan design\/extra\.js for --ms-\* token uses/);
  }
);

t("fails when a <style> inside a double-escaped script contains a var()", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // <!-- enters the escaped state and <script> the double-escaped
  // state, so the first </script> returns to the escaped state and
  // does not end the script: the <style> inside stays raw script
  // content and its var() is a real use, not CSS string content.
  append(
    root,
    "reference/index.html",
    '\n<script>const css = `<!--<script></script><style>"var(--ms-no-such-in-double-escaped)"</style>`;</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-in-double-escaped/);
});

t("fails when a <style> inside a double-escaped script with attributes contains a var()", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // A <script> open tag with attributes still enters the
  // double-escaped state; the first </script> only returns to the
  // escaped state, so the <style> inside stays raw.
  append(
    root,
    "reference/index.html",
    '\n<script><!--<script type="text/javascript"></script><style>"var(--ms-no-such-in-double-escaped-attr)"</style></script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-in-double-escaped-attr/);
});

t("fails when </script> followed by a space in the double-escaped state re-enters double-escaped", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // In the double-escaped state, </script followed by whitespace
  // returns to the escaped state immediately: the remainder is
  // script data, not an end tag, so the following <script>
  // re-enters the double-escaped state and the next </script>
  // only returns to escaped. The <style> stays raw script
  // content and its var() is a real use.
  append(
    root,
    "reference/index.html",
    '\n<script>const css = `<!--<script></script <script></script><style>"var(--ms-no-such-in-double-escaped-space)"</style>`;</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-in-double-escaped-space/);
});

t("fails when </script> followed by / in the double-escaped state re-enters double-escaped", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // "/" is a delimiter like whitespace: </script/ returns to
  // the escaped state without consuming the remainder, so the
  // following <script> re-enters the double-escaped state and
  // the <style> var() stays raw.
  append(
    root,
    "reference/index.html",
    '\n<script>const css = `<!--<script></script/<script></script><style>"var(--ms-no-such-in-double-escaped-slash)"</style>`;</script>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-in-double-escaped-slash/);
});

t("passes when </script> after a double-escaped close closes the script before a <style> string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The first </script> returns from double-escaped to escaped
  // only; the second </script> is in the escaped state and ends
  // the script, so the following <style> block is real CSS and
  // a var() inside its quoted string is string content.
  append(
    root,
    "reference/index.html",
    '\n<script><!--<script></script></script><style>.ms-extraction-test { content: "var(--ms-no-such-after-double-escaped-close)"; }</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
});

t("passes when </script> in the escaped state closes the script before a <style> string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // After <!-- the script is in the escaped state, so </script>
  // ends it; the following <style> block is real CSS and a var()
  // inside its quoted string is string content, not a use.
  append(
    root,
    "reference/index.html",
    '\n<script><!--</script><style>.ms-extraction-test { content: "var(--ms-no-such-after-escaped-close)"; }</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("passes when --> returns a double-escaped script to plain data so </script> closes it", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // --> in the double-escaped state returns to plain script data,
  // not the escaped state: a <script> after it opens nothing, so
  // the next </script> ends the script and the <style> string
  // after it is CSS string content, not a use. (Returning to the
  // escaped state instead would let that <script> double-escape
  // and swallow the </script>.)
  append(
    root,
    "reference/index.html",
    '\n<script><!--<script>--><script></script><style>.ms-extraction-test { content: "var(--ms-no-such-after-dashdash)"; }</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a <style> after </plaintext> contains a var() in a string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // Plaintext state ends only at EOF: </plaintext> is text, so the
  // <style> after it is still plaintext and its quoted var() stays
  // raw and is a real use.
  append(
    root,
    "reference/index.html",
    '\n<plaintext></plaintext><style>.ms-x{content:"var(--ms-no-such-after-plaintext-close)"}</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /--ms-no-such-after-plaintext-close/);
});

t("passes when a dotted <script.widget> element precedes a <style> string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The tag name is "script.widget", not "script": it is not a raw-text
  // element, so </script.widget> closes it and the following <style>
  // block is real CSS, with its quoted var() as string content.
  append(
    root,
    "reference/index.html",
    '\n<script.widget></script.widget><style>.ms-x { content: "var(--ms-no-such-after-dotted-script)"; }</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("passes when an underscored <script_widget> element precedes a <style> string", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // Underscores are part of the tag name too, so <script_widget> is
  // not the raw-text element script and the <style> block is CSS.
  append(
    root,
    "reference/index.html",
    '\n<script_widget></script_widget><style>.ms-x { content: "var(--ms-no-such-after-underscored-script)"; }</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});

t("fails when a real undefined token outside a string follows a dotted <script.widget>", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // The dotted element is not raw text, so the <style> block is
  // scanned string-aware: a var() outside a string is still a use.
  append(
    root,
    "reference/index.html",
    '\n<script.widget></script.widget><style>.ms-x { color: var(--ms-no-such-real-after-dotted-script); }</style>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-real-after-dotted-script/);
});

t("fails when a var() in a quoted string inside a <style.widget> block is raw text", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  // "style.widget" is not "style": the block opens no style element,
  // so its content stays raw and the quoted var() is a real use.
  append(
    root,
    "reference/index.html",
    '\n<style.widget>.ms-x { content: "var(--ms-no-such-in-dotted-style)"; }</style.widget>\n'
  );
  const { status, output } = runValidate(root);
  assert.equal(status, 1, output);
  assert.match(output, /FAIL: undefined tokens used:/);
  assert.match(output, /--ms-no-such-in-dotted-style/);
});

t("passes a clean repo", () => {
  const root = makeRepoCopy("ms-validate-token-strings-");
  const { status, output } = runValidate(root);
  assert.equal(status, 0, output);
  assert.match(output, /ok: all --ms-\* tokens used are defined/);
});
