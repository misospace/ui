#!/usr/bin/env bash
#
# CI-equivalent checks for misospace/ui. Mirrors .github/workflows/ci.yaml.
# Dependency-free: bash + grep/sed/sort/awk/find; the JSON/version checks
# run on python3 (stdlib only) or node, whichever is present — both are
# preinstalled on CI runners. Locally, they warn + skip only when neither is.
#
set -euo pipefail
cd "$(dirname "$0")/.."

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

ok() {
  echo "ok: $*"
}

# 1. Required files exist.
for f in \
  design/tokens.css \
  design/primitives.css \
  design/theme.js \
  reference/index.html \
  tests/theme.test.js \
  tests/contrast.test.js \
  tests/forced-colors.test.js \
  tests/release-assets.test.js \
  tests/shell.test.js \
  LICENSE \
  version.txt \
  release-please-config.json \
  .release-please-manifest.json \
  renovate.json \
  .github/labels.yaml \
  scripts/validate.sh \
  scripts/visual-evidence.js \
  scripts/release-assets.sh
do
  [ -f "$f" ] || fail "missing required file: $f"
done
ok "required files present"

# 2. JSON config files parse. python3 is preferred; node is the fallback, so a
#    machine without python3 still runs this check (node is this repo's local
#    test runtime). Warn + skip only when neither runtime is present.
if command -v python3 > /dev/null 2>&1 || command -v node > /dev/null 2>&1; then
  for f in release-please-config.json .release-please-manifest.json renovate.json; do
    if command -v python3 > /dev/null 2>&1; then
      python3 -m json.tool "$f" > /dev/null || fail "$f is not valid JSON"
    else
      node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$f" ||
        fail "$f is not valid JSON"
    fi
  done
  ok "JSON files parse"
else
  echo "warn: neither python3 nor node found; skipping JSON parse check"
fi

# 3. version.txt matches the release-please manifest (simple strategy keeps
#    these in sync; the release workflow also checks them against the tag).
#    Reads the manifest with python3 or node, whichever is present (same rule
#    as check 2).
if command -v python3 > /dev/null 2>&1 || command -v node > /dev/null 2>&1; then
  version_txt="$(tr -d '[:space:]' < version.txt)"
  if command -v python3 > /dev/null 2>&1; then
    manifest_version="$(python3 -c 'import json; print(json.load(open(".release-please-manifest.json"))["."])')"
  else
    manifest_version="$(node -p 'JSON.parse(require("fs").readFileSync(".release-please-manifest.json", "utf8"))["."]')"
  fi
  [ "$version_txt" = "$manifest_version" ] ||
    fail "version.txt ($version_txt) does not match manifest ($manifest_version)"
  ok "version.txt matches release-please manifest"
else
  echo "warn: neither python3 nor node found; skipping version.txt/manifest check"
fi

# 4. design/ is self-contained: no external resources, no network access,
#    no framework leakage. Consumers bundle these files offline. The scan
#    discovers every file under design/ — recursive grep, the same discovery
#    the token scan below uses — so a new file is gated from the day it
#    lands. -r (not -R) skips symlinks, FIFOs, and devices instead of
#    following or blocking on them.
if grep -rniE '@import|url\(|https?://' design/; then
  fail "design assets reference external resources"
fi
if grep -RniE 'fetch\(|XMLHttpRequest|import[ (]|require\(|document\.write|https?://' design/theme.js; then
  fail "design/theme.js reaches the network or uses dynamic loading"
fi
if grep -rniE 'tailwind|react|vue|angular|jquery|bootstrap' design/; then
  fail "design assets mention a frontend framework"
fi
ok "design assets are self-contained"

# 5. The ms- namespacing contract (docs/integration.md): every selector in the
#    shipped CSS is scoped under an ms- class, ':root' is the theme scope in
#    tokens.css only, and every custom property is prefixed --ms-. Element
#    selectors, universal/global resets, and unscoped comma-separated branches
#    fail here — including inside @media blocks. The scan discovers every CSS
#    file under design/ (one path per line, regular files only: symlinks,
#    FIFOs, and devices are not shipped assets and must not block or bypass
#    the scan), so a new file is gated from the day it lands. ':root' policy:
#    design/tokens.css is the only discovered file that may carry the ':root'
#    theme scope; every other discovered CSS file must scope every selector
#    under an ms- class. tests/namespacing.test.js is the regression coverage
#    for this check.
if ! design_css_files="$(find design -type f -iname '*.css' | LC_ALL=C sort)"; then
  fail "cannot list the CSS files under design/"
fi
if [ -z "$design_css_files" ]; then
  fail "no CSS files found under design/"
fi
if ! namespacing_violations="$(MS_UI_DESIGN_CSS="$design_css_files" awk -f - <<'AWK'
function report(path, line, msg) {
  printf "%s:%d: %s\n", path, line, msg
  nv++
}

# 1-based line number of byte position pos in css.
function lineof(css, pos,   tmp, c) {
  tmp = substr(css, 1, pos)
  c = gsub(/\n/, "\n", tmp)
  return c + 1
}

# Strip /* */ comments, keeping every line (and so every line number) intact.
# Strings are preserved, as in strip_css_comments: a /* or */ inside a "..."
# or '...' string is string content, not a comment delimiter, and a backslash
# inside a string escapes the next character. Without this, content: "/*" in
# the shipped CSS would open a comment and hide every selector after it. An
# unescaped newline ends a string (a bad-string token): the next line starts
# outside it, so a /* there is a comment again. Only a backslash escaping the
# newline itself — at end of line, or before a CR at end of line (the
# first half of the CRLF newline) — continues the string across lines. A
# backslash outside a string escapes the next character too (CSS Syntax 3
# 4.3.7): an escaped quote is an identifier character, not a string opener,
# and an escaped /* does not open a comment.
function strip_comments(css,   out, n, lines, i, last, line, s, d, in_c, in_s, esc, esc_nl, c, hexn) {
  n = split(css, lines, "\n")
  out = ""
  in_c = 0
  in_s = ""
  esc = 0
  esc_nl = 0
  # The last real line: split() leaves an empty final element for a
  # trailing newline, which is not a line of its own.
  last = n
  if (last > 0 && lines[last] == "") last--
  for (i = 1; i <= n; i++) {
    line = lines[i]
    s = ""
    while (length(line) > 0) {
      c = substr(line, 1, 1)
      if (in_c) {
        d = index(line, "*/")
        if (d == 0) {
          line = ""
        } else {
          line = substr(line, d + 2)
          in_c = 0
        }
      } else if (in_s != "") {
        if (esc) {
          s = s c
          esc = 0
          # Only an escaped CR at end of line keeps the string open:
          # it is the first half of the CRLF newline the \n separator
          # completes. An escaped FF is its own newline, so the \n
          # after it is a second, unescaped newline that ends it.
          esc_nl = (c == "\r")
          line = substr(line, 2)
        } else if (c == "\r" || c == "\f") {
          # A CR or FF inside a split line is a newline too: unescaped,
          # it ends the string here, as the \n separator below does.
          s = s c
          in_s = ""
          esc_nl = 0
          line = substr(line, 2)
        } else if (c == "\\") {
          s = s c
          esc = 1
          esc_nl = 0
          line = substr(line, 2)
        } else if (c == in_s) {
          s = s c
          in_s = ""
          esc_nl = 0
          line = substr(line, 2)
        } else {
          s = s c
          esc_nl = 0
          line = substr(line, 2)
        }
      } else if (c == "\\") {
        # Copy the escape whole — up to six hex digits plus one terminating
        # whitespace, or a single character — so the escaped character is
        # never re-read as a quote or a comment opener. A backslash at end
        # of line escapes nothing in this line (a backslash-newline is not
        # a valid escape), so the next line starts unescaped.
        s = s c
        line = substr(line, 2)
        if (length(line) > 0) {
          if (substr(line, 1, 1) ~ /[0-9a-fA-F]/) {
            hexn = 0
            while (hexn < 6 && length(line) > 0 && substr(line, 1, 1) ~ /[0-9a-fA-F]/) {
              s = s substr(line, 1, 1)
              line = substr(line, 2)
              hexn++
            }
            if (length(line) > 0 && substr(line, 1, 1) ~ /[[:space:]]/) {
              s = s substr(line, 1, 1)
              line = substr(line, 2)
            }
          } else {
            s = s substr(line, 1, 1)
            line = substr(line, 2)
          }
        }
      } else if (c == "\"" || c == "'") {
        s = s c
        in_s = c
        line = substr(line, 2)
      } else if (substr(line, 1, 2) == "/*") {
        line = substr(line, 3)
        in_c = 1
      } else {
        s = s c
        line = substr(line, 2)
      }
    }
    # Only a line before the last real line has a following line to
    # end a string at: a string still open on the last real line is
    # unterminated (fail closed — callers reconstruct every line with
    # a trailing \n, so that newline cannot be told from a real one).
    # The line's newline ends an open string unless a backslash escaped
    # that newline (esc, or a CR escaped just above — an escaped FF is
    # its own newline, so the \n after it ends the string): an unescaped
    # newline is a bad-string token, not a continuation.
    if (i < last) {
      if (in_s != "" && !esc && !esc_nl) in_s = ""
      esc = 0
      esc_nl = 0
    }
    out = out s "\n"
  }
  return out
}

# Flag custom property declarations that are not prefixed --ms-. A declaration
# is --name: preceded by line start, ';', '{', or '}' plus whitespace; usages
# like var(--ms-x) are not preceded by those and are skipped. The name is
# scanned character by character, so CSS escapes (a backslash with up to 6 hex
# digits plus an optional terminating space, or any escaped character) and
# non-ASCII bytes are name characters: an escaped or non-ASCII name missing
# the --ms- prefix is caught too. The prefix test runs on the decoded name, so
# a compliant token written with escapes (e.g. --\6d s-background) is not
# flagged; the report shows the source form. The scan avoids {n,m} regex
# intervals, which mawk does not support.
function check_custom_props(css, path,   n, lines, i, line, len, j, c, prev, name, dname, hex, val, k) {
  n = split(css, lines, "\n")
  for (i = 1; i <= n; i++) {
    line = lines[i]
    len = length(line)
    j = 1
    while (j <= len) {
      if (substr(line, j, 2) != "--") {
        j++
        continue
      }
      if (j > 1) {
        prev = substr(line, j - 1, 1)
        if (prev != ";" && prev != "{" && prev != "}" && prev !~ /[[:space:]]/) {
          j++
          continue
        }
      }
      j += 2
      name = "--"
      dname = "--"
      while (j <= len) {
        c = substr(line, j, 1)
        if (c == "\\") {
          j++
          hex = ""
          while (j <= len && length(hex) < 6 && substr(line, j, 1) ~ /[0-9a-fA-F]/) {
            hex = hex substr(line, j, 1)
            j++
          }
          if (hex != "") {
            name = name "\\" hex
            val = 0
            for (k = 1; k <= length(hex); k++) {
              val = val * 16 + index("0123456789abcdef", tolower(substr(hex, k, 1))) - 1
            }
            dname = dname sprintf("%c", val)
            if (j <= len && substr(line, j, 1) ~ /[[:space:]]/) {
              name = name substr(line, j, 1)
              j++
            }
          } else if (j <= len) {
            name = name "\\" substr(line, j, 1)
            dname = dname substr(line, j, 1)
            j++
          }
          continue
        }
        if (c == ":") {
          if (dname !~ /^--ms-/) {
            report(path, i, "custom property " name " is not prefixed --ms-")
          }
          j++
          break
        }
        if (c ~ /[[:space:]]/) {
          # Whitespace ends the name; a declaration may carry whitespace
          # before its colon. Anything else is not a declaration.
          while (j <= len && substr(line, j, 1) ~ /[[:space:]]/) j++
          if (j <= len && substr(line, j, 1) == ":") {
            if (dname !~ /^--ms-/) {
              report(path, i, "custom property " name " is not prefixed --ms-")
            }
            j++
          }
          break
        }
        if (c == ";" || c == "{" || c == "}" || c == "," || c == "(" || c == ")") break
        name = name c
        dname = dname c
        j++
      }
    }
  }
}

# Walk top-level rules: text before each '{' is a prelude. Group rules
# (@media & co) are recursed into; their preludes are real selectors. Other
# block at-rules (@keyframes, @font-face, ...) do not take page selectors and
# are not descended into. Statement at-rules (@import, @layer base;) share the
# prelude region with the next rule, so everything up to the last ';' is
# dropped first. base is the line offset of the region being walked: a nested
# block's own line numbers are relative to its '{', so the recursion adds the
# '{' line minus one, keeping reported line numbers file-absolute.
function walk(css, path, allow_root, base,   pos, n, brace, prelude, end, depth, ch, block, kw, nb, i, b, branches, raw, rn, drop, seg, started, bpos, j, c, k) {
  pos = 1
  n = length(css)
  while (pos <= n) {
    brace = index(substr(css, pos), "{")
    if (brace == 0) break
    brace = brace + pos - 1
    prelude = substr(css, pos, brace - pos)
    sub(/^[[:space:]]+/, "", prelude)
    sub(/[[:space:]]+$/, "", prelude)
    if (prelude ~ /^@/ && index(prelude, ";") > 0) {
      sub(/^.*;/, "", prelude)
      sub(/^[[:space:]]+/, "", prelude)
    }
    depth = 1
    end = brace + 1
    while (end <= n && depth > 0) {
      ch = substr(css, end, 1)
      if (ch == "{") depth++
      else if (ch == "}") depth--
      end++
    }
    block = substr(css, brace + 1, end - brace - 2)
    if (prelude ~ /^@/) {
      match(prelude, /^@[A-Za-z-]+/)
      kw = substr(prelude, 1, RLENGTH)
      if (kw == "@media" || kw == "@supports" || kw == "@layer" || kw == "@container") {
        walk(block, path, allow_root, base + lineof(css, brace) - 1)
      }
      pos = end
      continue
    }
    if (prelude != "") {
      nb = split(prelude, branches, ",")
      # Report each branch at its own line, not the rule's '{' line: scan the
      # raw prelude region (css[pos..brace-1]) and record the css position of
      # each comma segment's first non-whitespace character. A statement
      # at-rule prefix — the text the strip above drops — is skipped, and its
      # commas do not advance the segment count. Segment i of the scan
      # matches branches[i] from the split; lineof then reads the line back
      # file-absolute through base.
      raw = substr(css, pos, brace - pos)
      rn = length(raw)
      drop = 0
      for (j = 1; j <= rn; j++) {
        c = substr(raw, j, 1)
        if (c ~ /[[:space:]]/) continue
        if (c == "@") {
          for (k = 1; k <= rn; k++)
            if (substr(raw, k, 1) == ";") drop = k
        }
        break
      }
      seg = 1
      started = 0
      for (j = 1; j <= rn; j++) {
        c = substr(raw, j, 1)
        if (j <= drop) continue
        if (c == ",") { seg++; started = 0; continue }
        if (c ~ /[[:space:]]/) continue
        if (!started) { started = 1; bpos[seg] = pos + j - 1 }
      }
      for (i = 1; i <= nb; i++) {
        b = branches[i]
        sub(/^[[:space:]]+/, "", b)
        sub(/[[:space:]]+$/, "", b)
        if (b == "") continue
        if (b == ":root" && allow_root) continue
        if (b !~ /^\.ms-[A-Za-z0-9_-]+/) {
          report(path, base + lineof(css, bpos[i]), "selector \"" b "\" is not scoped under an ms- class")
        }
      }
    }
    pos = end
  }
}

function process(path, allow_root,   css, line, rc) {
  css = ""
  rc = getline line < path
  if (rc < 0) {
    # The file cannot be read: fail closed instead of scanning it empty.
    close(path)
    report(path, 0, "cannot read the file")
    return
  }
  while (rc > 0) {
    css = css line "\n"
    rc = getline line < path
  }
  close(path)
  css = strip_comments(css)
  check_custom_props(css, path)
  walk(css, path, allow_root, 0)
}

BEGIN {
  nv = 0
  # MS_UI_DESIGN_CSS carries the discovered CSS files, one path per line.
  # Only design/tokens.css may carry the ':root' theme scope; every other
  # discovered file is processed without it.
  nf = split(ENVIRON["MS_UI_DESIGN_CSS"], files, "\n")
  for (i = 1; i <= nf; i++) {
    if (files[i] == "") continue
    process(files[i], files[i] == "design/tokens.css" ? 1 : 0)
  }
  if (nv > 0) exit 1
}
AWK
)"; then
  fail "design CSS breaks the ms- namespacing contract:
$namespacing_violations"
fi
ok "design CSS selectors and custom properties are namespaced"

# 6-8. Token closure, class closure, and asset wiring share one scan: the
#    shipped design files — discovered under design/ instead of hard-coded —
#    and the reference page are read the way a browser reads markup. HTML and
#    CSS comments are stripped first, tags may span lines and
#    carry any attributes (quoted values are consumed whole), tag names run to
#    the first whitespace, "/", or ">" the way the tokenizer reads them (so
#    <link.foo> is an unknown element, not a <link>), class lists are
#    matched token by token, var() function names are decoded from CSS
#    escapes and matched case-insensitively, raw-text element content (script,
#    style, textarea, title, xmp, iframe, noembed, noframes, noscript,
#    plaintext) is text and not markup — style content included, so its
#    <!-- --> CDO/CDC tokens stay for the CSS scan — script content of a
#    script the browser runs is scanned for var() uses the way a design .js
#    file is (a data block or nomodule script carries data, not code), and
#    template content is inert. The scan prints one verdict line per
#    finding:
#      TOKEN_MISSING <name> <file>:<line>   an --ms-* use with no definition
#      TOKEN_UNREC <file>:<line> <detail>   a var() the scan cannot extract
#      CLASS_MISSING <name> <file>:<line>  an ms-* use with no definition
#      CLASS_UNLOADED <name> <file>:<line> <files>  an ms-* use defined only
#        in CSS files the page does not load
#      PAGE_UNREC <file>:<line> <detail>    markup the scan cannot read
#      DESIGN_UNREC <file> <detail>         a design file the scan cannot read
#      ASSET <tokens|primitives|theme>      the page loads that asset
#    Markup the scan cannot extract — a var() split across lines, an escaped
#    or empty token name, an element or comment that is never closed, a class
#    or style attribute carrying HTML character references — is reported, not
#    skipped, so markup drift fails the gate instead of passing it silently.
#    A design file of a type the scan cannot read — anything but .css or .js —
#    is reported the same way: its content could carry a var() use the scan
#    never sees.
#    An asset counts only when a real <link rel="stylesheet" href> or
#    <script src> outside any <template> carries the exact page-relative path
#    of the shipped file AND the browser would actually apply or run it: a
#    link whose media never applies (only an absent or "all" media counts), a
#    script whose type is a data block or that is nomodule (never executed in a
#    module-supporting browser), a value that merely contains the path, or a
#    tag inside inert template content does not count. tests/
#    validate-extraction.test.js is the regression coverage for all three
#    checks.
#    A class used on the page must carry styles on the page: the defined-class
#    set is the shipped CSS, but a class defined only in a design CSS file
#    the page does not link fails check 8 as unloaded — the contributing
#    files must be wired into the page. And a <base href> element sets the
#    document base URL the browser parses the page's relative URLs against,
#    so the scan reports it as PAGE_UNREC instead of comparing literal paths
#    the browser would resolve elsewhere.
# The design files are discovered, not hard-coded: every non-directory entry
# under design/ reaches the scan, one path per line, so a file added to
# design/ is scanned from the day it lands. The list travels through the
# environment, not awk -v, which would process backslashes in a path.
if ! design_files="$(find design '!' -type d | LC_ALL=C sort)"; then
  fail "cannot list the files under design/"
fi
if [ -z "$design_files" ]; then
  fail "no files found under design/"
fi
# Reject any entry the scan would block on or read as empty before it opens
# one: opening a FIFO (or a device/socket) for read blocks until a writer
# appears, so the awk getline scan below would hang instead of failing, and
# a device such as /dev/null would read as empty without a verdict. -f
# follows symlinks, so a symlink to a regular file passes; a dangling
# symlink or one to a directory also passes and still reaches the scan's
# DESIGN_UNREC verdict (its read fails). A symlink to anything else —
# a FIFO, device, or socket — is rejected like the target itself.
while IFS= read -r entry; do
  if [ -n "$entry" ] && [ ! -f "$entry" ]; then
    if [ -L "$entry" ] && { [ ! -e "$entry" ] || [ -d "$entry" ]; }; then
      continue
    fi
    fail "design/ entry is neither a regular file nor a readable symlink: $entry"
  fi
done <<EOF
$design_files
EOF
# A regular file the scan cannot read must fail closed here, per file,
# instead of being read as empty by the awk scan below. Only regular
# files (-f follows symlinks) are tested: a dangling symlink or one to
# a directory still reaches the awk scan's DESIGN_UNREC verdict, which
# the design-file tests pin. The same applies to every file under
# reference/, HTML or not: the scan only walks reference/index.html,
# so an unreadable extra file would otherwise pass unseen.
while IFS= read -r entry; do
  if [ -n "$entry" ] && [ -f "$entry" ] && [ ! -r "$entry" ]; then
    fail "cannot scan $entry for --ms-* token uses"
  fi
done <<EOF
$design_files
EOF
if ! reference_files="$(find reference '!' -type d | LC_ALL=C sort)"; then
  fail "cannot list the files under reference/"
fi
while IFS= read -r entry; do
  if [ -n "$entry" ] && [ -f "$entry" ] && [ ! -r "$entry" ]; then
    fail "cannot scan $entry for --ms-* token uses"
  fi
done <<EOF
$reference_files
EOF
if ! scan="$(MS_UI_DESIGN_FILES="$design_files" awk -v tokens=design/tokens.css -v page=reference/index.html -f - <<'AWK'
function line_of(text, pos,   c, k) {
  k = 1
  for (c = 1; c < pos; c++)
    if (substr(text, c, 1) == "\n") k++
  return k
}

# Sort arr[1..n] ascending, so the failure message is deterministic.
function isort(arr, n,   i, j, key) {
  for (i = 2; i <= n; i++) {
    key = arr[i]
    j = i - 1
    while (j >= 1 && arr[j] > key) {
      arr[j + 1] = arr[j]
      j--
    }
    arr[j + 1] = key
  }
}

# Read a whole file. rf_error is set to 1 when the file cannot be read —
# getline returns -1 on an error (an unreadable file, a dangling symlink, a
# directory), not 0 — so a caller that must not mistake "broken" for "empty"
# can check it. A caller that ignores rf_error still fails closed:
# design/tokens.css is read again by the classification loop, which reports
# an unreadable design file as DESIGN_UNREC before the checks run, and an
# unreadable reference page leaves check 8 with no asset verdicts to count.
function readfile(path, line, s, rc) {
  s = ""
  rf_error = 0
  while (1) {
    rc = getline line < path
    if (rc <= 0) break
    s = s line "\n"
  }
  if (rc < 0) rf_error = 1
  close(path)
  return s
}

# Position of the close tag of a raw-text element: "</" name followed by a
# boundary — whitespace, "/", ">", or the end of the text — the way a browser
# tokenizes it. "</scriptx" is not a close tag for <script>: the tag name keeps
# going. Returns the position of the "<", or 0 when the text carries no close
# tag for the element.
function find_raw_close(text, from, name,   low, k, pos, sb, bc) {
  low = tolower(text)
  pos = 0
  sb = from
  while (sb <= length(text)) {
    k = index(substr(low, sb), "</" name)
    if (k == 0) break
    pos = sb + k - 1
    bc = substr(low, pos + 2 + length(name), 1)
    if (bc == "" || bc ~ /[[:space:]]/ || bc == "/" || bc == ">") return pos
    sb = pos + 1
  }
  return 0
}

# Position of the close tag that ends a <script> element, following the
# HTML script-data states (script_escape: 0 plain, 1 escaped, 2
# double-escaped). <!-- enters the escaped state only from plain data; a
# <script> open tag (boundary after the name) enters double-escaped only
# from escaped; --> in either escaped state returns to plain data; and a
# </script> ends the script only from plain or escaped state. In the
# double-escaped state a </script> returns to escaped as soon as the name
# is followed by whitespace, "/", or ">": only the 8-char "</script"
# name is consumed and the delimiter is rescanned as script data, so a
# following <script> can re-enter double-escaped. find_raw_close would
# stop at that first </script> and misread the rest as markup. Returns
# the position of the "<", or 0 when the text carries no ending close.
# True when scanning script data from the start enters the
# double-escaped state (see find_script_close). Double-escaped data is
# HTML markup embedded in script data, not JS code strip_css_comments
# can model: its </script> and </style> slashes trip the regex-vs-
# division heuristic and blank the var() between them. Callers scan
# such content raw, fail-closed, instead of stripping it.
function script_has_double_escape(text,   i, esc, nxt) {
  i = 1
  esc = 0
  while (i <= length(text)) {
    if (esc > 0 && substr(text, i, 3) == "-->") { esc = 0; i += 3; continue }
    if (substr(text, i, 1) == "<") {
      if (esc == 0 && substr(text, i, 4) == "<!--") { esc = 1; i += 4; continue }
      if (esc == 1 && tolower(substr(text, i, 7)) == "<script") {
        nxt = substr(text, i + 7, 1)
        if (nxt == "" || nxt ~ /[[:space:]]/ || nxt == "/" || nxt == ">") return 1
      }
      if (esc == 2 && tolower(substr(text, i, 8)) == "</script") {
        nxt = substr(text, i + 8, 1)
        if (nxt == "" || nxt ~ /[[:space:]]/ || nxt == "/" || nxt == ">") { esc = 1; i += 8; continue }
      }
      i++; continue
    }
    i++
  }
  return 0
}

function find_script_close(text, from,   i, esc, nxt) {
  i = from
  esc = 0
  while (i <= length(text)) {
    if (esc > 0 && substr(text, i, 3) == "-->") { esc = 0; i += 3; continue }
    if (substr(text, i, 1) == "<") {
      if (esc == 0 && substr(text, i, 4) == "<!--") { esc = 1; i += 4; continue }
      if (esc == 1 && tolower(substr(text, i, 7)) == "<script") {
        nxt = substr(text, i + 7, 1)
        if (nxt == "" || nxt ~ /[[:space:]]/ || nxt == "/" || nxt == ">") { esc = 2; i++; continue }
      }
      if (tolower(substr(text, i, 8)) == "</script") {
        nxt = substr(text, i + 8, 1)
        if (nxt == "" || nxt ~ /[[:space:]]/ || nxt == "/" || nxt == ">") {
          if (esc == 2) { esc = 1; i += 8; continue }
          return i
        }
      }
      i++; continue
    }
    i++
  }
  return 0
}

# Strip HTML comments, keeping every newline inside them so reported line
# numbers stay file-absolute. An unterminated comment swallows the rest of the
# file; that is reported, not silently dropped. The pre-pass is tag-aware: it
# tracks when it is inside a tag and inside a quoted attribute value, so a
# "<!--" there is attribute text, not a comment open. Only a "<!--" in text
# between tags opens a comment. Without this, title="<!--" would eat the
# markup that follows it up to the next "-->" and let an undefined class slip
# through check 7. It is raw-text-aware: the content of every element whose
# content the HTML tokenizer treats as text (script, style, textarea, title,
# xmp, iframe, noembed, noframes, noscript, plaintext) is copied as-is, so a
# "<!--" in style content — a CDO token the CSS parser ignores, not a comment
# — cannot eat the rules that follow it before check 6 scans them.
function strip_html_comments(html,   out, i, n, c, in_tag, seg, span, k, j, nl, cstart, raw, tagname, name_done, st, rtpos, gt, seglen, tl, endtag) {
  out = ""
  n = length(html)
  i = 1
  in_tag = 0
  raw = ""
  tagname = ""
  name_done = 0
  st = 0
  endtag = 0
  while (i <= n) {
    c = substr(html, i, 1)
    if (raw != "") {
      # Inside a raw-text element the content is text, not markup: a "<!--"
      # here is content, not a comment open. Copy it as-is until a valid close
      # tag, mirroring the main parser's boundary-aware close-tag search, so a
      # "<!--" in script or style text cannot eat the markup that follows the
      # element. The main parser reports an unclosed element.
      if (raw == "plaintext") {
        # <plaintext> has no close tag: the browser consumes the rest of the
        # document as text. Copy it and stop.
        out = out substr(html, i)
        i = n + 1
        continue
      }
      # <script> content follows the script-data states: a </script>
      # inside a double-escaped region does not end it, so use the
      # state-aware close search there, not the first-close search.
      rtpos = (raw == "script") ? find_script_close(html, i) : find_raw_close(html, i, raw)
      if (rtpos == 0) {
        out = out substr(html, i)
        i = n + 1
      } else {
        gt = index(substr(html, rtpos), ">")
        if (gt == 0) {
          out = out substr(html, i)
          i = n + 1
        } else {
          seglen = rtpos + gt - i
          out = out substr(html, i, seglen)
          i = i + seglen
          raw = ""
        }
      }
      continue
    }
    if (in_tag) {
      # Inside a tag, in two regions. The name region runs to the first
      # whitespace, "/", or ">" — the tokenizer's tag name state appends every
      # other character to the name, quotes included — so "<link.foo" and
      # "<script"foo"" are single names, not a link or a script: the raw-text
      # check at the tag's ">" must see the full name, or it would switch
      # into raw-text mode for an element the browser does not treat as raw
      # text and leave a <!-- --> inside its content unstripped for the
      # walker. A leading "/" after "<" is an end tag, not part of the name:
      # it is consumed when the tag opens (below), so "</div"foo"" is one
      # end tag named div"foo", not a name ended by the slash, and an end
      # tag never opens raw-text mode (see the ">" branch below). The attribute
      # region uses the tokenizer's attribute-position state machine, the
      # same one the main walk's end-tag and start-tag parsers use: states
      # 0 before a name, 1 in a name, 2 after a name, 3 before a value,
      # 4 in a "..." value, 5 in a '...' value, 6 in an unquoted value,
      # 7 after a quoted value. A quote opens a quoted value only in state
      # 3 (before a value, i.e. only after "=" in attribute position); a
      # quote in a name or an unquoted value is an ordinary character, so
      # a stray quote cannot desync the pre-pass and leave a comment
      # unstripped. "=" in state 0 starts a name (state 1), "=" in states
      # 1 or 2 moves to state 3. A matching quote in state 4 or 5 moves to
      # state 7; in state 7 a non-whitespace, non-"/" character reconsumes
      # as a new name. A ">" outside states 4 and 5 ends the tag, in state
      # 3 too (a missing value). A quoted attribute value runs to its
      # matching quote (HTML has no backslash escapes in attribute values),
      # so a "<!--" inside it is just text. The tag name is captured so a
      # raw-text element (script/textarea/title) switches the pre-pass into
      # raw-text mode at its start tag — never at its end tag.
      if (c == ">" && st != 4 && st != 5) {
        in_tag = 0
        out = out c
        i++
        # Every raw-text element: its content is text to the HTML tokenizer,
        # never markup — not even a comment. <plaintext> joins the set but has
        # no close tag; the raw branch above copies it to the end. Only a
        # start tag opens it: a stray </style> before a comment must not
        # copy the comment (and any fake asset tags in it) through the end
        # of the page looking for a </style> that never comes.
        if (!endtag) {
          tl = tolower(tagname)
          if (index(" script textarea title style xmp iframe noembed noframes noscript plaintext ", " " tl " ") > 0)
            raw = tl
        }
      } else if (!name_done) {
        if (c ~ /[[:space:]]/ || c == "/") {
          name_done = 1
          st = 0
        } else {
          tagname = tagname c
        }
        out = out c
        i++
      } else if (st == 4) {
        if (c == "\"") st = 7
        out = out c
        i++
      } else if (st == 5) {
        if (c == "'") st = 7
        out = out c
        i++
      } else if (st == 6) {
        if (c ~ /[[:space:]]/) st = 0
        out = out c
        i++
      } else if (st == 3) {
        if (c ~ /[[:space:]]/) { }
        else if (c == "\"") st = 4
        else if (c == "'") st = 5
        else st = 6
        out = out c
        i++
      } else if (st == 2) {
        if (c ~ /[[:space:]]/) { }
        else if (c == "/") st = 0
        else if (c == "=") st = 3
        else st = 1
        out = out c
        i++
      } else if (st == 1) {
        if (c ~ /[[:space:]]/) st = 2
        else if (c == "/") st = 0
        else if (c == "=") st = 3
        out = out c
        i++
      } else if (st == 7) {
        if (c ~ /[[:space:]]/) st = 0
        else if (c == "/") st = 0
        else st = 1
        out = out c
        i++
      } else {
        if (c !~ /[[:space:]]/ && c != "/") st = 1
        out = out c
        i++
      }
    } else if (substr(html, i, 4) == "<!--") {
      # A comment in text between tags: skip to -->, keeping its newlines.
      cstart = i
      i += 4
      seg = index(substr(html, i), "-->")
      if (seg == 0) {
        print "PAGE_UNREC " page ":" line_of(html, cstart) " an HTML comment is never closed"
        break
      }
      span = substr(html, i, seg + 2)
      k = gsub(/\n/, "\n", span)
      nl = ""
      for (j = 0; j < k; j++) nl = nl "\n"
      out = out nl
      i += seg + 2
    } else if (c == "<" && (substr(html, i + 1, 1) ~ /[A-Za-z]/ || substr(html, i + 1, 1) == "!" || (substr(html, i + 1, 1) == "/" && substr(html, i + 2, 1) ~ /[A-Za-z]/))) {
      # A tag opens: <name, </name, or <!doctype / <!other. A leading "/"
      # marks an end tag and is not part of the name, so it is consumed
      # here before the name capture starts.
      in_tag = 1
      tagname = ""
      name_done = 0
      st = 0
      endtag = 0
      out = out c
      i++
      if (substr(html, i, 1) == "/") {
        endtag = 1
        out = out "/"
        i++
      }
    } else {
      # Text, or a "<" that does not open a tag.
      out = out c
      i++
    }
  }
  return out
}

# Strip /* */ comments, keeping every line (and so every line number) intact.
# Strings are preserved: a /* or */ inside a "..." or '...' string is string
# content, not a comment delimiter, so content: "/*" does not open a comment
# and swallow the rest of the rule (and the var() uses in it). A backslash
# inside a string escapes the next character. An unescaped newline ends a
# string (a bad-string token) instead of continuing it: the next line starts
# outside it, so a quote there opens a new string and a /* there is a comment.
# Only a backslash escaping the newline itself — at end of line, or before
# a CR at end of line (the first half of the CRLF newline) — continues the
# string across lines. A backslash outside a string escapes the next
# character too (CSS Syntax 3 4.3.7): an escaped quote is an identifier
# character, not a string opener, and an escaped /* does not open a
# comment. In JS mode only, a regex literal is kept whole for comment
# stripping: an unescaped / that is not // or /* and where a regex can
# start opens one. Inside a regex a backslash escapes the next
# character, [...] is a character class in which /, //, and /* are
# literal, and the first unescaped / outside a class closes it. The
# interior is blanked with spaces (same length, delimiters kept) so
# scan_css does not read pattern text such as var(--ms-x) inside a
# regex as a CSS use. A regex cannot span lines:
# in_re and in_re_class reset at the line boundary, with no verdict. A
# regex can start when there is no previous significant character, when
# the previous significant character is an operator/opener
# `([{,;:=!&|?~^<>+-*/%`, or when the previous identifier word is a
# keyword that takes an expression (return, throw, typeof, case, delete,
# void, in, of, instanceof, new, yield, await, else, do, default;
# `extends` counts only while a class is pending (class_pending),
# since it is a contextual keyword: class heritage is an expression,
# so a / after a heritage extends opens a regex, but a bare
# `extends` identifier divided by / stays division);
# prev_sig and prev_word track those across lines, except return,
# throw, and yield, which forbid a newline before the operand: at
# a line end a genuine keyword is cleared and prev_sig resets to
# statement position (""). A var/let/const declarator is cleared
# the same way, but only when lookahead shows the next line does
# not continue the declaration (see the line-end block). A
# previous identifier,
# number, closing )/]/}, quote, or backtick means the / is division, with
# two statement-position exceptions: a ) closing a control header
# (if/while/for/switch/catch/with) and a } closing a block, tracked with
# paren/brace stacks (pstack/bstack), allow a regex — a / after a
# grouping ) or object-literal } is division. An adjacent second + or -
# is postfix ++/-- (a value), so a / after x++ or x-- is division, and a
# run of adjacent dots is the spread operator `...` (prev_sig "..."),
# so a / after ... opens a regex while a single dot (x.y, 1.) does not.
# A closing regex slash records prev_sig as "}" — a
# value sentinel, not the "/" itself, so a division after a regex is not
# re-read as a new regex; a word after "." (word_dot) is a property name,
# never a keyword. A `(` after `await` is a control header when the word
# before `await` is `for` (`for await (` or `for await(`): prev_prev_word,
# shifted on every word flush, holds that word when `await` itself has
# been flushed to prev_word. A pending `class` (class_pending, with
# class_decl for a statement-position declaration, not a property
# `obj.class`, and class_pdepth/class_brdepth for the paren and bracket
# depths at which the `class` word was seen) is recorded wherever a
# `class` word is flushed or met, and
# a `{` at the recorded class_pdepth and class_brdepth while one is
# pending is a block for a declaration and an object for a class
# expression, so a `}` after a heritage call such as
# `class X extends factory() {}` is a block close, not a value; a `{`
# inside a heritage call at a different pdepth, or inside a computed
# member expression (`class X extends bases[{}] {}`, where [ and ] do
# not move pdepth but do move brdepth), does not consume the outer
# pending class. A nested `class` before the outer body opens
# saves the outer pending class on a small stack
# (cstack/cstack_pdepth/cstack_brdepth/cdepth), restored when the pending class is
# consumed. A `case` word, or a `default` word inside a block brace (a
# switch body, not an object literal or top-level `export default`),
# sets case_pending and records case_pdepth/case_bdepth at the word;
# the following `:` sets case_colon, which makes a `class` after it a
# declaration — a blanket prev_sig ":" rule would misclassify
# `cond ? A : class {}` and `{ default: class {} }`. Only a `:` or
# `;` at the recorded pdepth/bdepth converts or clears case_pending:
# a `:` or `;` at a deeper depth is inside the case expression
# (`case (cond ? a : b):`, `case {a: 1}:`) and leaves it pending. A
# ternary `?` at the recorded depth (not `?.` or `??`) increments
# case_ternary, so a `:` at the recorded depth first answers that
# `?` and only a `:` with no pending `?` is the case terminator
# (`case cond ? a : b:`). case_colon is cleared by any intervening
# significant token. A label colon — a `:` whose previous
# significant character is statement position ("", ";", "{", ":",
# a control-header `)`, or a block-closing `}`) and whose innermost
# brace is not an object literal — sets label_colon, kept across
# following words and cleared by the next significant token. A `}`
# counts only when it closed a block, not a value: a ternary first
# branch ending in `}` (cond ? {} : function) leaves prev_sig "}"
# but is an expression. A ternary colon (previous significant
# character "?") and an object colon do not set it.
# A `function` word sets func_kw and func_decl: a
# declaration only in statement position (prev_sig "", ";", "{", "}",
# a control-header `)`, case_colon, or label_colon) and not after an
# expression keyword (return, throw, typeof,
# and the rest). `export default function f() {}` and the anonymous
# form are declarations too (HoistableDeclaration), so `default` is
# not an expression keyword here: prev_sig is already statement
# position and prev_word "default" must not force func_decl to false.
# `export default /re/` still takes an expression, so `default` stays
# in the regex-opener keyword list. func_decl marks the paren stack
# entry "funcdecl", whose closing ) and body { are statement position.
# class_decl uses the same statement-position test, plus label_colon.
# `file` and `base` shape the reports for an
# unterminated comment or string; the text's first line is file line `base`.
# First significant token on line `start` (1-based), skipping
# whitespace and comment material (// and /* */, including a block
# comment opened on the current line and closed on this one).
# Sets res[1] to the remainder of the line holding that token, res[2]
# to 1 (the token starts there), and res[3] to 1 when a token was
# found, 0 otherwise; res[4] is 1 when the line was blank or
# comment-only and more lines follow. JS lookahead only: a
# declaration may continue after intervening blank or comment-only
# lines, so a bare next-line test would end it by ASI too early.
# A blank or comment-only next line defers the decision to the
# following line end instead of scanning ahead: no state changes
# on such a line, so deferring is equivalent and stays O(1).
function decl_next_token(lines, start, end, start_in_c, res,   k, d, t, cmt) {
  res[1] = ""
  res[2] = 1
  res[3] = 0
  res[4] = 0
  if (start > end) return
  t = lines[start]
  cmt = start_in_c
  k = 1
  while (k <= length(t)) {
    if (cmt) {
      d = index(substr(t, k), "*/")
      if (d == 0) break
      k += d + 1
      cmt = 0
      continue
    }
    if (substr(t, k, 1) ~ /[[:space:]]/) { k++; continue }
    if (substr(t, k, 2) == "//") break
    if (substr(t, k, 2) == "/*") { cmt = 1; k += 2; continue }
    res[1] = substr(t, k)
    res[2] = 1
    res[3] = 1
    return
  }
  if (start < end) res[4] = 1
}
function strip_css_comments(css, file, base, mode,   out, n, lines, i, last, line, s, d, in_c, cstart, in_s, sstart, esc, esc_nl, c, hexn, in_re, in_re_class, prev_sig, prev_word, prev_prev_word, prev_prev_prev_word, cur_word, eff, can, word_dot, dot_pending, pstack, bstack, pdepth, bdepth, brdepth, prev_adj, dot_run, prev_control_close, prev_close, last_paren_control, last_paren_kind, func_kw, func_decl, class_pending, class_decl, class_pdepth, class_brdepth, cstack, cstack_pdepth, cstack_brdepth, cdepth, case_pending, case_colon, case_pdepth, case_bdepth, case_ternary, case_prev_adj, top, bc_label, stmt_close, label_colon, colon_prev_sig, colon_prev_close, prev_brace_close, decl_asi, nxt_line, nxt_k, decl_next_word, in_decl, decl_bare, decl_pdepth, decl_bdepth, decl_brdepth, decl_nxt, decl_sp, decl_st_p, decl_st_b, decl_st_br) {
  # \r and \r\n are line terminators too, so split on them as well
  # as \n: a \r-only break must run the line-end ASI blocks below.
  n = split(css, lines, /\r\n|\n|\r/)
  out = ""
  in_c = 0
  in_s = ""
  esc = 0
  esc_nl = 0
  in_re = 0
  in_re_class = 0
  prev_sig = ""
  prev_word = ""
  prev_prev_word = ""
  prev_prev_prev_word = ""
  cur_word = ""
  word_dot = 0
  dot_pending = 0
  pdepth = 0
  bdepth = 0
  brdepth = 0
  prev_adj = ""
  dot_run = 0
  prev_control_close = 0
  prev_close = ""
  last_paren_control = 0
  stmt_close = 0
  label_colon = 0
  prev_brace_close = ""
  last_paren_kind = ""
  func_kw = 0
  func_decl = 0
  class_pending = 0
  class_decl = 0
  class_pdepth = 0
  class_brdepth = 0
  cdepth = 0
  case_pending = 0
  case_colon = 0
  case_pdepth = 0
  case_bdepth = 0
  case_ternary = 0
  in_decl = 0
  decl_bare = 0
  decl_pdepth = 0
  decl_bdepth = 0
  decl_brdepth = 0
  decl_sp = 0
  # The last real line: split() leaves an empty final element for a
  # trailing newline, which is not a line of its own.
  last = n
  if (last > 0 && lines[last] == "") last--
  for (i = 1; i <= n; i++) {
    line = lines[i]
    s = ""
    while (length(line) > 0) {
      c = substr(line, 1, 1)
      if (in_c) {
        # Inside a comment: skip to */; strings do not apply inside one.
        d = index(line, "*/")
        if (d == 0) {
          line = ""
        } else {
          line = substr(line, d + 2)
          in_c = 0
        }
      } else if (in_s != "") {
        # Inside a string: copy to the closing quote, honoring backslash
        # escapes, so an escaped quote does not end the string early.
        if (esc) {
          s = s c
          esc = 0
          # Only an escaped CR at end of line keeps the string open:
          # it is the first half of the CRLF newline the \n separator
          # completes. An escaped FF is its own newline, so the \n
          # after it is a second, unescaped newline that ends it.
          esc_nl = (c == "\r")
          line = substr(line, 2)
        } else if ((c == "\r" || c == "\f") && !(mode == "js" && in_s == "`")) {
          # A CR or FF inside a split line is a newline too: unescaped,
          # it ends the string here, as the \n separator below does.
          s = s c
          prev_sig = in_s
          prev_adj = in_s
          prev_control_close = 0
          last_paren_control = 0
          prev_close = ""
          case_colon = 0
          dot_pending = 0
          in_s = ""
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          esc_nl = 0
          line = substr(line, 2)
        } else if (c == "\\") {
          s = s c
          esc = 1
          esc_nl = 0
          line = substr(line, 2)
        } else if (c == in_s) {
          s = s c
          prev_sig = c
          prev_adj = c
          prev_control_close = 0
          last_paren_control = 0
          prev_close = ""
          case_colon = 0
          dot_pending = 0
          in_s = ""
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          esc_nl = 0
          line = substr(line, 2)
        } else {
          s = s c
          esc_nl = 0
          line = substr(line, 2)
        }
      } else if (in_re) {
        # Inside a JS regex literal: blank the interior with spaces
        # (same length, delimiters kept), so a // or /* in it is
        # regex text, not a comment opener, and pattern text such as
        # var(--ms-x) is not read by scan_css as a CSS use. A backslash
        # escapes the next character whole, including inside a class;
        # a ] exits a class; the first unescaped / outside a class
        # closes it.
        if (c == "\\") {
          s = s " "
          line = substr(line, 2)
          if (length(line) > 0) {
            s = s " "
            line = substr(line, 2)
          }
        } else if (in_re_class) {
          s = s " "
          if (c == "]") in_re_class = 0
          line = substr(line, 2)
        } else if (c == "[") {
          s = s " "
          in_re_class = 1
          line = substr(line, 2)
        } else if (c == "/") {
          s = s c
          in_re = 0
          # Value sentinel, not "/": a / after a regex is division.
          prev_sig = "}"
          prev_adj = "}"
          prev_control_close = 0
          last_paren_control = 0
          prev_close = ""
          case_colon = 0
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          word_dot = 0
          dot_pending = 0
          line = substr(line, 2)
        } else {
          s = s " "
          line = substr(line, 2)
        }
      } else if (c == "\\") {
        # Copy the escape whole — up to six hex digits plus one terminating
        # whitespace, or a single character — so the escaped character is
        # never re-read as a quote or a comment opener. A backslash at end
        # of line escapes nothing in this line (a backslash-newline is not
        # a valid escape), so the next line starts unescaped.
        s = s c
        line = substr(line, 2)
        if (length(line) > 0) {
          if (substr(line, 1, 1) ~ /[0-9a-fA-F]/) {
            hexn = 0
            while (hexn < 6 && length(line) > 0 && substr(line, 1, 1) ~ /[0-9a-fA-F]/) {
              s = s substr(line, 1, 1)
              line = substr(line, 2)
              hexn++
            }
            if (length(line) > 0 && substr(line, 1, 1) ~ /[[:space:]]/) {
              s = s substr(line, 1, 1)
              line = substr(line, 2)
            }
          } else {
            s = s substr(line, 1, 1)
            line = substr(line, 2)
          }
        }
        cur_word = ""
        prev_word = ""
        prev_prev_word = ""
        word_dot = 0
        dot_pending = 0
        # The escape is an identifier character (a value), not an
        # operator: record it with the same value sentinel as a
        # closing regex slash.
        prev_sig = "}"
        prev_adj = "}"
        prev_control_close = 0
        last_paren_control = 0
        stmt_close = 0
        label_colon = 0
        prev_brace_close = ""
        prev_close = ""
        case_colon = 0
      } else if (c == "\"" || c == "'" || (mode == "js" && c == "`")) {
        # A quote outside a comment opens a string.
        s = s c
        dot_pending = 0
        prev_adj = c
        prev_control_close = 0
        last_paren_control = 0
        stmt_close = 0
        label_colon = 0
        prev_brace_close = ""
        prev_close = ""
        case_colon = 0
        in_s = c
        cur_word = ""
        prev_word = ""
        prev_prev_word = ""
        sstart = i
        line = substr(line, 2)
      } else if (mode == "js" && c == "/" && substr(line, 2, 1) != "/" && substr(line, 2, 1) != "*" && (can = ((eff = (cur_word != "" ? cur_word : prev_word)) != "" ? (!word_dot && (index(" return throw typeof case delete void in of instanceof new yield await else do default ", " " eff " ") > 0 || (eff == "extends" && class_pending && ((cur_word != "" && (prev_word == "class" || prev_prev_word == "class")) || (cur_word == "" && (prev_prev_word == "class" || (prev_prev_word != "" && prev_prev_prev_word == "class"))))))) : (prev_sig == "" || index("([{,;:=!&|?~^<>+-*/%", prev_sig) > 0 || prev_sig == "..." || (prev_sig == ")" && prev_control_close) || (prev_sig == "}" && prev_close == "block"))))) {
        # A / where a regex can start, and not // or /* (the guard
        # falls through to the comment branches), opens a regex literal.
        # A ) closing a control header (if/while/for/switch/catch/with)
        # and a } closing a block are statement positions, so a / there
        # opens a regex; a ) or } closing an expression or object literal
        # is a value, so the / is division (see the tracking below).
        s = s c
        in_re = 1
        in_re_class = 0
        prev_adj = c
        prev_control_close = 0
        last_paren_control = 0
        stmt_close = 0
        label_colon = 0
        prev_brace_close = ""
        prev_close = ""
        case_colon = 0
        cur_word = ""
        prev_word = ""
        prev_prev_word = ""
        word_dot = 0
        dot_pending = 0
        line = substr(line, 2)
      } else if (mode == "js" && substr(line, 1, 2) == "//") {
        # A // outside a string starts a JS line comment: the rest
        # of the line is comment, so drop it — a /* inside one
        # must not open a block comment that swallows the
        # executable code on the following lines.
        line = ""
      } else if (substr(line, 1, 2) == "/*") {
        # A /* outside a string and a comment opens a comment. Flush
        # a word in progress first, as whitespace does: a comment
        # is a token boundary, so class X/*c*/extends must not merge
        # the name and the heritage keyword into one word.
        if (cur_word != "") {
          if (cur_word == "function") {
            func_kw = 1
            func_decl = ((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)
          }
          if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
          if (cur_word == "class" && !word_dot) {
            if (class_pending) {
              cdepth++
              cstack[cdepth] = class_decl
              cstack_pdepth[cdepth] = class_pdepth
              cstack_brdepth[cdepth] = class_brdepth
            }
            class_pending = 1
            class_decl = (((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || prev_word == "export" || prev_word == "default" || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)) ? 1 : 0
            class_pdepth = pdepth
            class_brdepth = brdepth
          }
          case_colon = 0
          # Same decl_bare / in_decl update as the whitespace and
          # line-end flushes: a comment is a token boundary, so a
          # word flushed here is still a bare declarator (or arms
          # the declaration) for the line-end ASI lookahead.
          decl_bare = (((prev_word == "var" || prev_word == "let" || prev_word == "const") || (in_decl && prev_sig == "," && pdepth == decl_pdepth && bdepth == decl_bdepth && brdepth == decl_brdepth)) && !word_dot) ? 1 : 0
          if ((cur_word == "var" || cur_word == "let" || cur_word == "const") && !word_dot) {
            # A declaration armed inside another declaration's
            # initializer (var x = function () { var z; }, y) is
            # nested: save the outer state on the declaration stack
            # so ending the inner declaration restores it instead of
            # losing it. Same-depth arming means the previous
            # declaration already ended; there is nothing to save.
            if (in_decl && (pdepth != decl_pdepth || bdepth != decl_bdepth || brdepth != decl_brdepth)) {
              decl_sp++
              decl_st_p[decl_sp] = decl_pdepth
              decl_st_b[decl_sp] = decl_bdepth
              decl_st_br[decl_sp] = decl_brdepth
            }
            in_decl = 1; decl_pdepth = pdepth; decl_bdepth = bdepth; decl_brdepth = brdepth
          }
          prev_prev_prev_word = prev_prev_word
          prev_prev_word = prev_word
          prev_word = cur_word
          cur_word = ""
        }
        prev_adj = ""
        dot_run = 0
        line = substr(line, 3)
        in_c = 1
        cstart = i
      } else {
        # Track the previous significant character/word for the JS
        # regex-vs-division decision: identifier characters accumulate
        # into cur_word, whitespace completes a word, and any other
        # significant character (digit, punctuation) becomes prev_sig.
        # A digit continues an identifier already under way (foo1,
        # foo1return): digits may not start one, so a digit with no
        # cur_word is a number and stays a value via prev_sig.
        if (c ~ /[A-Za-z_$]/ || c ~ /[^\000-\177]/ || (cur_word != "" && c ~ /[0-9]/)) {
          # A dot before the word makes it a property name. Capture
          # that from dot_pending (set by the dot below), not from
          # prev_sig, which still reads "." after a property word
          # itself (obj.return return: the second return is genuine).
          # dot_pending survives whitespace, so obj . return counts.
          if (cur_word == "") { word_dot = dot_pending; dot_pending = 0 }
          cur_word = cur_word c
          prev_adj = c
          prev_control_close = 0
          last_paren_control = 0
          prev_close = ""
        } else if (c ~ /[[:space:]]/) {
          if (cur_word != "") {
            if (cur_word == "function") {
              func_kw = 1
              func_decl = ((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)
            }
            if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
            if (cur_word == "class" && !word_dot) {
              if (class_pending) {
                cdepth++
                cstack[cdepth] = class_decl
                cstack_pdepth[cdepth] = class_pdepth
                cstack_brdepth[cdepth] = class_brdepth
              }
              class_pending = 1
              class_decl = (((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || prev_word == "export" || prev_word == "default" || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)) ? 1 : 0
              class_pdepth = pdepth
              class_brdepth = brdepth
            }
            case_colon = 0
            # decl_bare: the flushed word is a bare declarator when
            # it follows var/let/const, or a comma at the depths
            # recorded when in_decl was armed (var x, y). Delimiters
            # do not clear in_decl: an initializer may contain
            # ( { [ ... ], and its closing delimiter restores the
            # recorded depths, so the next top-level comma arms.
            # A comma inside an initializer is at a deeper depth
            # and does not arm.
            decl_bare = (((prev_word == "var" || prev_word == "let" || prev_word == "const") || (in_decl && prev_sig == "," && pdepth == decl_pdepth && bdepth == decl_bdepth && brdepth == decl_brdepth)) && !word_dot) ? 1 : 0
            if ((cur_word == "var" || cur_word == "let" || cur_word == "const") && !word_dot) {
            # A declaration armed inside another declaration's
            # initializer (var x = function () { var z; }, y) is
            # nested: save the outer state on the declaration stack
            # so ending the inner declaration restores it instead of
            # losing it. Same-depth arming means the previous
            # declaration already ended; there is nothing to save.
            if (in_decl && (pdepth != decl_pdepth || bdepth != decl_bdepth || brdepth != decl_brdepth)) {
              decl_sp++
              decl_st_p[decl_sp] = decl_pdepth
              decl_st_b[decl_sp] = decl_bdepth
              decl_st_br[decl_sp] = decl_brdepth
            }
            in_decl = 1; decl_pdepth = pdepth; decl_bdepth = bdepth; decl_brdepth = brdepth
          }
            prev_prev_prev_word = prev_prev_word
            prev_prev_word = prev_word
            prev_word = cur_word
            cur_word = ""
          }
          # word_dot persists with prev_word: a flushed property
          # name is still a property name at the next /.
          # prev_adj clears: only an immediately adjacent second
          # + or - is a postfix ++/--, not a separate operator.
          # dot_run clears too: dots separated by whitespace are not
          # a spread operator.
          prev_adj = ""
          dot_run = 0
        } else if (mode == "js" && c == "(") {
          # Remember whether this paren is a control header so its
          # closing ) can be told from an expression grouping.
          eff = (cur_word != "" ? cur_word : prev_word)
          if (eff == "function") {
            func_kw = 1
            func_decl = ((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)
          }
          if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
          if (cur_word == "class" && !word_dot) {
            if (class_pending) {
              cdepth++
              cstack[cdepth] = class_decl
              cstack_pdepth[cdepth] = class_pdepth
              cstack_brdepth[cdepth] = class_brdepth
            }
            class_pending = 1
            class_decl = (((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || prev_word == "export" || prev_word == "default" || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)) ? 1 : 0
            class_pdepth = pdepth
            class_brdepth = brdepth
          }
          case_colon = 0
          pdepth++
          if (func_kw) {
            pstack[pdepth] = (func_decl ? "funcdecl" : "funcexpr")
            func_kw = 0
            func_decl = 0
          } else {
            pstack[pdepth] = (eff != "" && !word_dot && (index(" if while for switch catch with ", " " eff " ") > 0 || (eff == "await" && (prev_word == "for" || prev_prev_word == "for")))) ? "control" : "expr"
          }
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          word_dot = 0
          dot_pending = 0
          prev_sig = c
          prev_adj = c
          prev_control_close = 0
          last_paren_control = 0
          stmt_close = 0
          label_colon = 0
          prev_brace_close = ""
          prev_close = ""
        } else if (mode == "js" && c == "{") {
          # Remember whether this brace is a block or an object
          # literal so its closing } can be told apart. A block
          # follows a control header, else/try/do/finally, or a
          # statement position; any other context is an expression.
          eff = (cur_word != "" ? cur_word : prev_word)
          if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
          case_colon = 0
          bdepth++
          # A pending class body at the pdepth and bracket depth
          # recorded for it is a block for a class declaration and an
          # object for a class expression, even after a heritage call
          # (class X extends factory() {}). A { at a different pdepth
          # (the body of a nested class inside factory(...)) or inside
          # a computed member expression (class X extends bases[{}] {},
          # where [ and ] do not move pdepth) does not consume the outer
          # pending class.
          if (class_pending && !(prev_sig == ")" && (last_paren_kind == "funcdecl" || last_paren_kind == "funcexpr")) && pdepth == class_pdepth && brdepth == class_brdepth) {
            bstack[bdepth] = class_decl ? "block" : "object"
            class_pending = 0
            if (cdepth > 0) {
              class_decl = cstack[cdepth]
              class_pdepth = cstack_pdepth[cdepth]
              class_brdepth = cstack_brdepth[cdepth]
              cdepth--
              class_pending = 1
            }
          } else if (eff != "" && index(" return throw typeof delete void yield await new case in of instanceof default ", " " eff " ") > 0) {
            bstack[bdepth] = "object"
          } else if ((eff != "" && index(" else try do finally ", " " eff " ") > 0) || prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}" || (prev_sig == ")" && last_paren_control) || (prev_sig == ")" && last_paren_kind == "funcdecl") || (prev_sig == ":" && !(bdepth > 1 && bstack[bdepth-1] == "object"))) {
            # A : is a label or switch-case block unless the
            # innermost enclosing brace is an object literal.
            bstack[bdepth] = "block"
          } else {
            bstack[bdepth] = "object"
          }
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          word_dot = 0
          dot_pending = 0
          prev_sig = c
          prev_adj = c
          prev_control_close = 0
          last_paren_control = 0
          stmt_close = 0
          label_colon = 0
          prev_brace_close = ""
          prev_close = ""
        } else if (mode == "js" && c == ")") {
          if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
          case_colon = 0
          last_paren_kind = (pdepth > 0) ? pstack[pdepth--] : ""
          if (in_decl && (pdepth < decl_pdepth || bdepth < decl_bdepth || brdepth < decl_brdepth)) {
            # The declaration's scope ended. A declaration nested
            # inside an outer declaration's initializer saved the
            # outer state on the stack: restore it instead of
            # dropping the outer declaration with the inner one.
            if (decl_sp > 0) {
              decl_pdepth = decl_st_p[decl_sp]
              decl_bdepth = decl_st_b[decl_sp]
              decl_brdepth = decl_st_br[decl_sp]
              decl_sp--
            } else {
              in_decl = 0
            }
          }
          prev_control_close = (last_paren_kind == "control") ? 1 : 0
          # Kept across following words (function/class/name) so a
          # declaration after a control header is recognised; cleared
          # by the next significant token (below).
          stmt_close = prev_control_close
          last_paren_control = prev_control_close
          label_colon = 0
          prev_brace_close = ""
          prev_close = ""
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          word_dot = 0
          dot_pending = 0
          prev_sig = c
          prev_adj = c
        } else if (mode == "js" && c == "}") {
          if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
          case_colon = 0
          prev_close = (bdepth > 0 && (top = bstack[bdepth--]) == "block") ? "block" : "value"
          if (in_decl && (pdepth < decl_pdepth || bdepth < decl_bdepth || brdepth < decl_brdepth)) {
            # The declaration's scope ended. A declaration nested
            # inside an outer declaration's initializer saved the
            # outer state on the stack: restore it instead of
            # dropping the outer declaration with the inner one.
            if (decl_sp > 0) {
              decl_pdepth = decl_st_p[decl_sp]
              decl_bdepth = decl_st_b[decl_sp]
              decl_brdepth = decl_st_br[decl_sp]
              decl_sp--
            } else {
              in_decl = 0
            }
          }
          prev_control_close = 0
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          word_dot = 0
          dot_pending = 0
          prev_sig = c
          prev_adj = c
          stmt_close = 0
          label_colon = 0
          prev_brace_close = prev_close
        } else {
          # Bracket depth: [ and ] never move pdepth, but a { inside a
          # computed member expression (class X extends bases[{}] {}) sits
          # at the class's recorded pdepth and must not consume the pending
          # class body; the body brace is the one at the recorded bracket
          # depth as well.
          if (c == "[") { brdepth++ }
          else if (c == "]") {
            brdepth--
            if (in_decl && (pdepth < decl_pdepth || bdepth < decl_bdepth || brdepth < decl_brdepth)) {
              # Same scope-ended rule as the ) and } closes: a
              # nested declaration restores the outer state.
              if (decl_sp > 0) {
                decl_pdepth = decl_st_p[decl_sp]
                decl_bdepth = decl_st_b[decl_sp]
                decl_brdepth = decl_st_br[decl_sp]
                decl_sp--
              } else {
                in_decl = 0
              }
            }
          }
          colon_prev_sig = prev_sig
          colon_prev_close = prev_brace_close
          if (cur_word == "function") {
            func_kw = 1
            func_decl = ((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)
          }
          if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
          if (cur_word == "class" && !word_dot) {
            if (class_pending) {
              cdepth++
              cstack[cdepth] = class_decl
              cstack_pdepth[cdepth] = class_pdepth
              cstack_brdepth[cdepth] = class_brdepth
            }
            class_pending = 1
            class_decl = (((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || prev_word == "export" || prev_word == "default" || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)) ? 1 : 0
            class_pdepth = pdepth
            class_brdepth = brdepth
          }
          case_colon = 0
          cur_word = ""
          prev_word = ""
          prev_prev_word = ""
          word_dot = 0
          # An adjacent second + or - is postfix ++/--, a value:
          # record the value sentinel so a following / is division,
          # not a regex opener (x++ / 2, not x++ /re/).
          # An adjacent dot extends a dot run: a run of three is the
          # spread operator, recorded as prev_sig "..." so a following
          # / opens a regex. A run of one or two stays prev_sig ".",
          # a value marker, so x.y and 1..default are still member
          # access (word_dot still applies).
          case_prev_adj = prev_adj
          if (c == ".") {
            dot_run = (prev_adj == ".") ? dot_run + 1 : 1
            # Only a single (or doubled) member-access dot makes the
            # next word a property: not a spread ... (the next word
            # is a value), and not a decimal point (1. return: prev_sig
            # is the digit, unlike foo1. where identifier chars leave
            # prev_sig at the preceding operator).
            dot_pending = (dot_run < 3 && prev_sig !~ /[0-9]/) ? 1 : 0
            prev_sig = (dot_run >= 3) ? "..." : "."
            prev_adj = "."
          } else {
            dot_pending = 0
            dot_run = 0
            prev_sig = ((c == "+" || c == "-") && prev_adj == c) ? "}" : c
            # The sentinel doubles as prev_adj, so a third adjacent
            # + or - is a binary operator again (x+++ /re/ is x++
            # plus a regex), not another postfix.
            prev_adj = prev_sig
          }
          if (c == "?") {
            if (case_pending && pdepth == case_pdepth && bdepth == case_bdepth && case_prev_adj != "?" && substr(line, 2, 1) != "?" && (substr(line, 2, 1) != "." || substr(line, 3, 1) ~ /[0-9]/)) case_ternary++
          } else if (c == ":") {
            if (case_pending && pdepth == case_pdepth && bdepth == case_bdepth) {
              if (case_ternary > 0) case_ternary--
              else { case_colon = 1; case_pending = 0; case_ternary = 0 }
              label_colon = 0
            } else if (((colon_prev_sig == "" || colon_prev_sig == ";" || colon_prev_sig == "{" || colon_prev_sig == ":") || (colon_prev_sig == ")" && stmt_close) || (colon_prev_sig == "}" && colon_prev_close == "block")) && !(bdepth > 0 && bstack[bdepth] == "object")) {
              # A label colon: the statement before the colon started at
              # statement position, and the innermost brace is not an
              # object literal. A "}" alone is not enough: a ternary
              # first branch ending in "}" (cond ? {} : function)
              # also leaves prev_sig "}", but that close is a value,
              # not a block. A ternary colon (colon_prev_sig "?") and
              # an object colon do not set it, so a function/class
              # after them stays an expression.
              label_colon = 1
            } else {
              label_colon = 0
            }
          } else if (c == ";") {
            # Only a semicolon at the declaration's recorded depths
            # ends it: a semicolon inside a nested initializer (a
            # function body, parens, brackets) leaves the outer
            # declaration open, so the comma after it still adds a
            # declarator. A nested declaration that saved the outer
            # state on the stack hands it back here.
            if (in_decl && pdepth == decl_pdepth && bdepth == decl_bdepth && brdepth == decl_brdepth) {
              if (decl_sp > 0) {
                decl_pdepth = decl_st_p[decl_sp]
                decl_bdepth = decl_st_b[decl_sp]
                decl_brdepth = decl_st_br[decl_sp]
                decl_sp--
              } else {
                in_decl = 0
              }
            }
            if (case_pending && pdepth == case_pdepth && bdepth == case_bdepth) {
              case_pending = 0
              case_ternary = 0
            }
          }
          prev_control_close = 0
          stmt_close = 0
          if (c != ":") { label_colon = 0; prev_brace_close = "" }
          prev_close = ""
        }
        s = s c
        line = substr(line, 2)
      }
    }
    # Only a line before the last real line has a following line to
    # end a string at: a string still open on the last real line is
    # unterminated (fail closed — callers reconstruct every line with
    # a trailing \n, so that newline cannot be told from a real one).
    # The line's newline ends an open string unless a backslash escaped
    # that newline (esc, or a CR escaped just above — an escaped FF is
    # its own newline, so the \n after it ends the string): an unescaped
    # newline is a bad-string token, not a continuation, so it earns no
    # unterminated-string verdict below — only a string still open at
    # end of text does.
    if (i < last) {
      if (in_s != "" && !esc && !esc_nl && !(mode == "js" && in_s == "`")) {
        prev_sig = in_s
        prev_adj = in_s
        prev_control_close = 0
        prev_close = ""
        dot_pending = 0
        in_s = ""
        cur_word = ""
        prev_word = ""
        prev_prev_word = ""
      }
      esc = 0
      esc_nl = 0
    }
    if (cur_word != "") {
      if (cur_word == "function") {
        func_kw = 1
        func_decl = ((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)
      }
      if ((cur_word == "case" || cur_word == "default") && !word_dot && (cur_word == "case" || (bdepth > 0 && bstack[bdepth] == "block"))) { case_pending = 1; case_pdepth = pdepth; case_bdepth = bdepth; case_ternary = 0 }
      if (cur_word == "class" && !word_dot) {
        if (class_pending) {
          cdepth++
          cstack[cdepth] = class_decl
          cstack_pdepth[cdepth] = class_pdepth
          cstack_brdepth[cdepth] = class_brdepth
        }
        class_pending = 1
        class_decl = (((prev_sig == "" || prev_sig == ";" || prev_sig == "{" || prev_sig == "}") || (prev_sig == ")" && stmt_close) || prev_word == "export" || prev_word == "default" || case_colon || label_colon) && !(prev_word != "" && index(" return throw await yield typeof delete void new case in of instanceof extends ", " " prev_word " ") > 0)) ? 1 : 0
        class_pdepth = pdepth
        class_brdepth = brdepth
      }
      case_colon = 0
      # Same decl_bare / in_decl update as the whitespace flush
      # above: a word flushed at the line end is still a bare
      # declarator for the line-end ASI lookahead below.
      decl_bare = (((prev_word == "var" || prev_word == "let" || prev_word == "const") || (in_decl && prev_sig == "," && pdepth == decl_pdepth && bdepth == decl_bdepth && brdepth == decl_brdepth)) && !word_dot) ? 1 : 0
      if ((cur_word == "var" || cur_word == "let" || cur_word == "const") && !word_dot) {
        # Same nested-arming rule as the whitespace and comment
        # flushes: a declaration armed inside another declaration's
        # initializer saves the outer state on the stack.
        if (in_decl && (pdepth != decl_pdepth || bdepth != decl_bdepth || brdepth != decl_brdepth)) {
          decl_sp++
          decl_st_p[decl_sp] = decl_pdepth
          decl_st_b[decl_sp] = decl_bdepth
          decl_st_br[decl_sp] = decl_brdepth
        }
        in_decl = 1; decl_pdepth = pdepth; decl_bdepth = bdepth; decl_brdepth = brdepth
      }
      prev_prev_prev_word = prev_prev_word
      prev_prev_word = prev_word
      prev_word = cur_word
      cur_word = ""
      # word_dot persists with prev_word: a word flushed at the line
      # end is still a property name for the next line's decision.
    }
    # return, throw, and yield forbid a line terminator before
    # their operand: a { on the next line is a block, not the
    # operand (return\n{}). debugger, break, and continue are
    # statements that end at the line boundary (ASI; a break or
    # continue label must be on the same line): the next line starts
    # at statement position. Check prev_word here, not only in the
    # flush above: a trailing space flushes the word earlier, and
    # that path must not let the keyword survive the line end.
    # Clearing the keyword also resets prev_sig to statement
    # position (""): the previous significant character (e.g. the
    # ) of if (x)) must not survive as a value, or a / on the next
    # line would read as division and hide a regex such as /[//]/.
    # A word after a dot (word_dot) is a property name, not the
    # keyword (obj.return, obj.debugger): prev_sig stays ".", so a /
    # on the next line is division continuing the property access.
    # The other expression keywords (typeof, delete, void, await,
    # case, new, ...) take an operand on the next line, so prev_word
    # must survive the line end for the / or { decision there
    # (if (x) typeof\n/[//]/ is a regex, not division).
    # A break or continue label is on the same line as its keyword,
    # so at the line end prev_word holds the label and prev_prev_word
    # the keyword (bc_label): the statement still ends at the line
    # boundary and the next line starts at statement position. A label
    # is a plain identifier, never a property name, so word_dot does
    # not apply to this case and the prev_sig reset is not guarded by
    # it (invalid input such as continue obj.x fails closed).
    bc_label = (prev_word != "" && (prev_prev_word == "break" || prev_prev_word == "continue")) ? 1 : 0
    if (prev_word == "return" || prev_word == "throw" || prev_word == "yield" || prev_word == "debugger" || prev_word == "break" || prev_word == "continue" || bc_label) {
      prev_word = ""
      prev_prev_word = ""
      if (!word_dot || bc_label) {
        prev_sig = ""
        prev_control_close = 0
        last_paren_control = 0
        prev_close = ""
      }
    }
    # A var/let/const declarator ending a line: at the line end
    # prev_word holds the declarator and decl_bare marks it as
    # one (a trailing space flushes the same way; a comma
    # declarator such as var x, y is a declarator too). Unlike
    # break/continue, a declaration may continue on the next
    # line (var x\n= 5, var x\n, y), so the line end is decided
    # by lookahead at the next line's first significant token:
    # only a token that can continue a bare declarator (an
    # initializer =, a next declarator ,, or the ) of a for
    # header) keeps the declarator in place. Anything else
    # cannot be parsed as part of the declaration, so ASI ends
    # it at the line boundary and the next line starts at
    # statement position. A / is such a token: / cannot continue
    # a declarator, so var x\n/[//]/ is a regex statement, not
    # division (a / after a plain value, x\n/ 2, still continues
    # that expression and keeps prev_word). Blank and comment-only
    # lines are not the continuation token: decl_next_token
    # defers past them, so only the first significant token
    # decides. No significant token at all (end of input)
    # is still ASI.
    decl_asi = 0
    if (mode == "js" && i < n && prev_word != "" && decl_bare) {
      decl_next_token(lines, i + 1, n, in_c, decl_nxt)
      nxt_line = decl_nxt[1]
      nxt_k = decl_nxt[2]
      decl_asi = (decl_nxt[3] == 1 && index("=,)", substr(nxt_line, nxt_k, 1)) == 0) || (decl_nxt[3] == 0 && decl_nxt[4] == 0) ? 1 : 0
    }
    if (decl_asi) {
      prev_word = ""
      prev_prev_word = ""
      # The bare declarator's declaration ends at the line boundary.
      # A nested declaration hands the outer state back from the
      # declaration stack instead of dropping it with the inner one.
      if (decl_sp > 0) {
        decl_pdepth = decl_st_p[decl_sp]
        decl_bdepth = decl_st_b[decl_sp]
        decl_brdepth = decl_st_br[decl_sp]
        decl_sp--
      } else {
        in_decl = 0
      }
      decl_bare = 0
      if (!word_dot) {
        prev_sig = ""
        prev_control_close = 0
        last_paren_control = 0
        prev_close = ""
      }
    }
    # The same ASI end for a declaration whose last token is not a
    # bare declarator (var x = f(), var x = 5): at the recorded
    # depths, a next line that cannot continue the initializer
    # expression ends the declaration, so in_decl must not
    # survive to arm a comma on the next line as a declarator
    # (var x = f()\nfoo, bar\n/ 2 would otherwise read the /
    # as a regex). A binary operator, ., (, [, /, or ` continues
    # the expression, and so do the in/of/instanceof words; a
    # plain identifier, number, or other token does not. An
    # adjacent ++ or -- is not a binary operator at a line
    # start: postfix ++/-- cannot cross a line terminator, so
    # it is a prefix operator on a new statement and ASI ends
    # the declaration (a space-separated + + or += still
    # continues the initializer).
    # Inside an unclosed initializer the depths differ and the
    # line end is not a statement end.
    if (!decl_asi && mode == "js" && i < n && in_decl && pdepth == decl_pdepth && bdepth == decl_bdepth && brdepth == decl_brdepth && (prev_word != "" || prev_sig == ")" || prev_sig == "]" || prev_sig == "}" || prev_sig ~ /[0-9]/ || prev_sig == "\"" || prev_sig == "'" || prev_sig == "`") && !(prev_word != "" && index(" return throw typeof delete void yield await new case in of instanceof else do default ", " " prev_word " ") > 0)) {
      decl_next_token(lines, i + 1, n, in_c, decl_nxt)
      nxt_line = decl_nxt[1]
      nxt_k = decl_nxt[2]
      if ((decl_nxt[3] == 0 && decl_nxt[4] == 0) || (decl_nxt[3] == 1 && index("=,)", substr(nxt_line, nxt_k, 1)) == 0 && (index("+-*/%<>=&|^?:.([`", substr(nxt_line, nxt_k, 1)) == 0 || (substr(nxt_line, nxt_k, 1) == "+" && substr(nxt_line, nxt_k + 1, 1) == "+") || (substr(nxt_line, nxt_k, 1) == "-" && substr(nxt_line, nxt_k + 1, 1) == "-")) && !(substr(nxt_line, nxt_k, 1) == "!" && substr(nxt_line, nxt_k + 1, 1) == "=") && !(substr(nxt_line, nxt_k, 1) ~ /[A-Za-z_$]/))) {
        # The declaration ends at the line boundary; a nested
        # declaration restores the outer state from the stack.
        if (decl_sp > 0) {
          decl_pdepth = decl_st_p[decl_sp]
          decl_bdepth = decl_st_b[decl_sp]
          decl_brdepth = decl_st_br[decl_sp]
          decl_sp--
        } else {
          in_decl = 0
        }
        decl_bare = 0
      }
      else if (substr(nxt_line, nxt_k, 1) ~ /[A-Za-z_$]/) {
        decl_next_word = ""
        while (nxt_k <= length(nxt_line) && substr(nxt_line, nxt_k, 1) ~ /[A-Za-z0-9_$]/) { decl_next_word = decl_next_word substr(nxt_line, nxt_k, 1); nxt_k++ }
        if (decl_next_word != "in" && decl_next_word != "of" && decl_next_word != "instanceof") {
          if (decl_sp > 0) {
            decl_pdepth = decl_st_p[decl_sp]
            decl_bdepth = decl_st_b[decl_sp]
            decl_brdepth = decl_st_br[decl_sp]
            decl_sp--
          } else {
            in_decl = 0
          }
          decl_bare = 0
        }
      }
    }
    # prev_adj does not survive a newline: a + on the next line is
    # a fresh operator, not a postfix (x+\n+ /re/ is not x++ /re/).
    # A dot run does not survive it either: dots on different lines
    # are not a spread operator.
    prev_adj = ""
    dot_run = 0
    # A regex cannot span lines: reset it at every line boundary,
    # with no verdict, like the string reset above.
    in_re = 0
    in_re_class = 0
    out = out s "\n"
  }
  if (in_c)
    print "TOKEN_UNREC " file ":" (base + cstart - 1) " a /* comment is never closed"
  else if (in_s != "")
    print "TOKEN_UNREC " file ":" (base + sstart - 1) " a string is never closed"
  return out
}

  # Blank the contents of quoted strings (quotes kept, interiors
  # replaced with spaces) so a .ms- name inside a declaration value
  # such as content: "example .ms-no-such-class" is not mistaken for
  # a selector. Comments are already gone when this runs.
  function blank_css_strings(text,   out, i, L, c, q) {
    out = ""
    i = 1
    L = length(text)
    while (i <= L) {
      c = substr(text, i, 1)
      if (c == "\"" || c == "'") {
        q = c
        out = out c
        i++
        while (i <= L) {
          if (substr(text, i, 1) == "\\") { out = out "  "; i += 2; continue }
          if (substr(text, i, 1) == q) { out = out q; i++; break }
          out = out " "
          i++
        }
      } else {
        out = out c
        i++
      }
    }
    return out
  }

# Parse a tag's attribute region into parallel arrays ATTR_NAME[], ATTR_VAL[],
# and ATTR_VPOS[] (1-based position of the value's first character within the
# tag, 0 when the attribute carries no value); return the count. Quoted values
# are consumed whole, so a quote inside a value cannot end an attribute or
# fake a later one, and a tag may span lines.
function parse_attrs(tag,   i, L, c, name, val, q, start, vpos, count) {
  count = 0
  i = 1
  L = length(tag)
  while (i <= L) {
    c = substr(tag, i, 1)
    if (c ~ /[[:space:]]/ || c == "/") { i++; continue }
    name = c
    i++
    while (i <= L && substr(tag, i, 1) !~ /[[:space:]]/ && substr(tag, i, 1) != "/" && substr(tag, i, 1) != "=") {
      name = name substr(tag, i, 1)
      i++
    }
    while (i <= L && substr(tag, i, 1) ~ /[[:space:]]/) i++
    val = ""
    vpos = 0
    if (i <= L && substr(tag, i, 1) == "=") {
      i++
      while (i <= L && substr(tag, i, 1) ~ /[[:space:]]/) i++
      if (i <= L && (substr(tag, i, 1) == "\"" || substr(tag, i, 1) == "'")) {
        q = substr(tag, i, 1)
        i++
        start = i
        while (i <= L && substr(tag, i, 1) != q) i++
        val = substr(tag, start, i - start)
        vpos = start
        if (i <= L) i++
      } else {
        start = i
        vpos = i
        while (i <= L && substr(tag, i, 1) !~ /[[:space:]]/) i++
        val = substr(tag, start, i - start)
      }
    }
    count++
    ATTR_NAME[count] = name
    ATTR_VAL[count] = val
    ATTR_VPOS[count] = vpos
  }
  return count
}

# Decode the CSS identifier that starts at position i of text, the way a
# browser tokenizes it: identifier characters pass through (a byte at or
# above 0x80 can be part of a multi-byte UTF-8 name), and a backslash escape
# decodes to its code point — up to six hex digits plus an optional
# terminating whitespace, or the escaped character itself (CSS Syntax 3
# 4.3.7). A backslash followed by a newline is not a valid escape (4.3.8) and
# a backslash at the end of the text decodes to nothing usable; both end the
# identifier where they sit. IDENT_NAME receives the decoded identifier and
# IDENT_END the position just past its last source character. A decoded code
# point outside ASCII printable range becomes a "\1" marker: it can never
# spell "var", and mawk's sprintf("%c") wraps code points above 255.
function decode_ident(text, i, n,   e, c, hex, val, kk) {
  IDENT_NAME = ""
  e = i
  while (e <= n) {
    c = substr(text, e, 1)
    if (c == "\\") {
      e++
      if (e > n) {
        IDENT_END = n + 1
        return
      }
      if (substr(text, e, 1) == "\n") {
        IDENT_END = e
        return
      }
      hex = ""
      while (e <= n && length(hex) < 6 && substr(text, e, 1) ~ /[0-9a-fA-F]/) {
        hex = hex substr(text, e, 1)
        e++
      }
      if (hex != "") {
        val = 0
        for (kk = 1; kk <= length(hex); kk++)
          val = val * 16 + index("0123456789abcdef", tolower(substr(text, e - length(hex) + kk - 1, 1))) - 1
        if (e <= n && substr(text, e, 1) ~ /[[:space:]]/) e++
        if (val > 31 && val < 127)
          IDENT_NAME = IDENT_NAME sprintf("%c", val)
        else
          IDENT_NAME = IDENT_NAME "\1"
      } else {
        c = substr(text, e, 1)
        IDENT_NAME = IDENT_NAME c
        e++
      }
      continue
    }
    if (c ~ /[A-Za-z0-9_-]/ || c ~ /[^\000-\177]/) {
      IDENT_NAME = IDENT_NAME c
      e++
      continue
    }
    break
  }
  IDENT_END = e
}

# True when a rel attribute value carries the "stylesheet" keyword: rel is a
# whitespace-separated keyword set, matched ASCII case-insensitively (HTML
# spec). An empty or keyword-less value is not a stylesheet.
function rel_is_stylesheet(rel,   nr, r, t) {
  nr = split(tolower(rel), r, /[[:space:]]+/)
  for (t = 1; t <= nr; t++)
    if (r[t] == "stylesheet") return 1
  return 0
}

# True when a <link rel="stylesheet">'s media attribute lets the CSS apply to
# the page. A stylesheet with no media attribute, or with media="all" (trimmed,
# ASCII case-insensitive), applies in every media environment; the shipped
# design styles must apply unconditionally. Any other media value is a media
# query whose match depends on the environment — the scan does not model it —
# so the stylesheet does not count and check 8 fails closed on it (HTML
# Standard: the media attribute is a media query; "all" matches everything).
function link_media_applies(has_media, media,   v) {
  if (!has_media) return 1
  v = media
  sub(/^[[:space:]]+/, "", v)
  sub(/[[:space:]]+$/, "", v)
  return tolower(v) == "all"
}

# True when a <script> executes in the reference environment — a user agent
# with module-script support — so its src is fetched and run. The type
# attribute decides (HTML Standard 4.12.1): absent or the empty string is a
# classic script; "module" is a JavaScript module script; a JavaScript MIME
# type essence match is a classic script. Any other value is a data block: the
# user agent does not process it, and its src never loads. nomodule runs the
# script only in user agents without module support, so it never runs in the
# reference environment. The essence list is MIME Sniffing 4.6, matched after
# stripping MIME parameters (the essence is type/subtype without them).
function script_executes(has_type, type, has_nomodule,   v) {
  if (has_nomodule) return 0
  if (!has_type) return 1
  v = type
  sub(/^[[:space:]]+/, "", v)
  sub(/[[:space:]]+$/, "", v)
  v = tolower(v)
  # "" and "module" match the whole (trimmed) value, not a MIME essence: a
  # value that only becomes one of them after stripping MIME parameters
  # (e.g. "module;x") is a data block, so they are tested before the strip.
  if (v == "" || v == "module") return 1
  sub(/;.*$/, "", v)
  sub(/[[:space:]]+$/, "", v)
  return index(JS_MIME_ESSENCES, " " v " ") > 0
}

# Scan css text for var() references. Every --ms-* name is recorded as a use;
# useloc[] keeps the first site as "<file>:<line>". In CSS text ("css" mode)
# quoted strings are skipped: a var() inside a "..." or '...' string is
# string content, not a use, so content: "var(--ms-x)" does not name a
# token. A backslash inside a string escapes the next character, so an
# escaped quote does not end the string early. A backslash outside a string
# escapes the next character too: an escaped quote is an identifier
# character, not a string opener. An unescaped newline (LF, CR,
# or FF) ends the string as a bad-string token instead of continuing it, so
# a var() on the next line is scanned again; only a backslash escaping the
# newline itself continues the string. A string still open at the end of the
# text runs to the end and emits no verdict, as strip_css_comments already
# reports it as TOKEN_UNREC before this scan runs. In JS text ("js" mode: a design .js file or an inline script) strings
# are not skipped, as their content can carry CSS the browser applies;
# regex interiors are already blanked by strip_css_comments, so pattern
# text is not scanned here. The
# function name is read the way a browser reads it: an identifier decoded
# from CSS escapes, matched
# ASCII case-insensitively against "var" (a browser calls var() for VAR( and
# v\61r( alike — web-platform-tests variable-reference-20 is a match test),
# followed by a literal "(". The argument name carries non-ASCII bytes too —
# a browser reads them as identifier characters — so it is never truncated
# mid-identifier: var(--ms-primaryé) names --ms-primaryé, not the defined
# --ms-primary followed by junk. A var() the scan cannot extract a name from —
# one that runs to the end of the text, or whose name is empty or written with
# a CSS escape — is reported as TOKEN_UNREC instead of being skipped. `base`
# is the file line of text's first character, so the reported line stays
# file-absolute for excerpts (style blocks, style attributes).
function scan_css(text, file, base, mode,   n, i, j, k, start, c, name, pos, vstart, p, q, run) {
  n = length(text)
  i = 1
  while (i <= n) {
    c = substr(text, i, 1)
    # A backslash outside a string escapes the next character: an escaped
    # quote is an identifier character, not a string opener, and an
    # escaped /* is not a comment opener. The whole run of backslashes
    # decides: an odd run leaves the last backslash escaping the next
    # character, while an even run pairs them all off, so the quote after
    # \\ is a real opener. Any other escape (hex or single character)
    # reaches decode_ident below, which reads it as part of an
    # identifier, so a hex escape that decodes to a quote never reaches
    # the quote test either.
    if (mode != "js" && c == "\\") {
      j = i
      while (j <= n && substr(text, j, 1) == "\\") j++
      run = j - i
      if (j <= n && (substr(text, j, 1) == "\"" || substr(text, j, 1) == "'" ||
                     (substr(text, j, 1) == "/" && substr(text, j + 1, 1) == "*"))) {
        # Odd run: skip the run and the escaped character. Even run:
        # skip only the run, so the quote is re-read as a string opener.
        i = (run % 2 == 1) ? j + 1 : j
        continue
      }
    }
    # A quote opens a string in CSS text: skip to the matching closing
    # quote, honoring backslash escapes (a backslash skips the next
    # character, so an escaped quote does not close the string). An
    # unescaped newline ends the string as a bad-string token, so the
    # scan resumes after it instead of pairing the quote with a later
    # one; a backslash escaping the newline (LF, CR, or FF, CRLF counting
    # as one) is skipped with it and the string continues. An
    # unterminated string runs to the end of the text. JS text is not
    # skipped, as a JS string can carry CSS.
    if (mode != "js" && (c == "\"" || c == "'")) {
      q = c
      i++
      while (i <= n) {
        if (substr(text, i, 1) == "\\") {
          i++
          if (i <= n) {
            if (substr(text, i, 1) == "\r" && substr(text, i + 1, 1) == "\n") i += 2
            else i++
          }
          continue
        }
        if (substr(text, i, 1) == "\n" || substr(text, i, 1) == "\r" || substr(text, i, 1) == "\f") {
          i++
          if (substr(text, i - 1, 1) == "\r" && substr(text, i, 1) == "\n") i++
          break
        }
        if (substr(text, i, 1) == q) { i++; break }
        i++
      }
      continue
    }
    # Only an identifier start can begin a spelling of var( — a digit, a
    # parenthesis, or any other character cannot, and a browser never reads
    # var() there.
    if (c !~ /[A-Za-z_\\-]/ && c !~ /[^\000-\177]/) { i++; continue }
    # An identifier cannot start mid-identifier: the previous character must
    # not continue one or an escape. Without this, the "var(" inside "myvar("
    # or "9var(" would read as a call.
    if (i > 1) {
      p = substr(text, i - 1, 1)
      if (p ~ /[A-Za-z0-9_-]/ || p == "\\" || p ~ /[^\000-\177]/) { i++; continue }
    }
    decode_ident(text, i, n)
    vstart = i
    if (tolower(IDENT_NAME) != "var" || IDENT_END > n || substr(text, IDENT_END, 1) != "(") {
      i = IDENT_END
      continue
    }
    j = IDENT_END + 1
    while (j <= n && substr(text, j, 1) ~ /[[:space:]]/) j++
    if (j > n) {
      print "TOKEN_UNREC " file ":" (base + line_of(text, vstart) - 1) " var( runs to the end of the text with no argument"
      break
    }
    c = substr(text, j, 1)
    if (c == ")") {
      print "TOKEN_UNREC " file ":" (base + line_of(text, j) - 1) " var() carries no argument"
      i = j + 1
      continue
    }
    if (c == "\\") {
      print "TOKEN_UNREC " file ":" (base + line_of(text, j) - 1) " a custom-property name written with a CSS escape cannot be extracted"
      i = j + 1
      continue
    }
    if (c != "-") { i = j; continue }
    if (substr(text, j, 2) != "--") { i = j; continue }
    k = j + 2
    start = k
    while (k <= n && (substr(text, k, 1) ~ /[A-Za-z0-9_-]/ ||
                      substr(text, k, 1) ~ /[^\000-\177]/)) k++
    if (k <= n && substr(text, k, 1) == "\\") {
      print "TOKEN_UNREC " file ":" (base + line_of(text, start) - 1) " a custom-property name written with a CSS escape cannot be extracted"
      i = k + 1
      continue
    }
    name = substr(text, start, k - start)
    if (name == "") {
      print "TOKEN_UNREC " file ":" (base + line_of(text, start) - 1) " var(-- carries no name"
      i = k + 1
      continue
    }
    if (name == "ms-") {
      print "TOKEN_UNREC " file ":" (base + line_of(text, start) - 1) " var(--ms- carries an empty token name"
      i = k + 1
      continue
    }
    if (name ~ /^ms-/) {
      pos = base + line_of(text, start) - 1
      if (!(("--" name) in useloc)) {
        useloc["--" name] = file ":" pos
        seen_use["--" name] = 1
      }
    }
    i = k
  }
}

BEGIN {
  # JavaScript MIME type essences (MIME Sniffing 4.6), space-delimited for a
  # whole-token match. A <script> whose type matches one of these is a classic
  # script and executes; any other type value is a data block.
  JS_MIME_ESSENCES = " application/ecmascript application/javascript application/x-ecmascript application/x-javascript text/ecmascript text/javascript text/javascript1.0 text/javascript1.1 text/javascript1.2 text/javascript1.3 text/javascript1.4 text/javascript1.5 text/jscript text/livescript text/x-ecmascript text/x-javascript "

  # The shipped design files, one path per line, discovered by the caller.
  # Every one is CSS or the theme script; a file of any other type is
  # reported, not skipped, so a var() use inside it fails the gate instead
  # of passing silently.
  nf = split(ENVIRON["MS_UI_DESIGN_FILES"], dfiles, "\n")

  # The defined-token set: declarations at the start of a line in tokens.css
  # (the rule the previous grep used). Read before any use is compared. A
  # non-ASCII byte is an identifier character the way a browser reads one,
  # so the name class carries it too: a defined --ms-primaryé resolves the
  # use of that exact name, and only that name.
  tokdef = strip_css_comments(readfile(tokens), tokens, 1, "css")
  nt = split(tokdef, tlines, "\n")
  for (i = 1; i <= nt; i++) {
    if (match(tlines[i], /^[[:space:]]*--ms-([A-Za-z0-9_-]|[^\000-\177])+:/)) {
      name = tlines[i]
      sub(/^[[:space:]]*/, "", name)
      sub(/:.*$/, "", name)
      defined[name] = 1
    }
  }

  # Classify the discovered files. CSS content feeds the token scan and is
  # kept for the defined-class sets, built after the page walk — the shipped
  # set from every discovered CSS file, the loaded subset from the files the
  # page links; JS content feeds the token scan (its strings can carry CSS);
  # anything else is reported without being read. A .css or .js file that
  # cannot be read is reported too: reading it as empty would hide its var()
  # uses without a verdict.
  ncss = 0
  for (fi = 1; fi <= nf; fi++) {
    f = dfiles[fi]
    if (f == "") continue
    if (f !~ /\.css$/ && f !~ /\.js$/) {
      print "DESIGN_UNREC " f " a design file the scan cannot read: only .css and .js files are scanned"
      continue
    }
    content = readfile(f)
    if (rf_error) {
      print "DESIGN_UNREC " f " a design file the scan cannot read: the file could not be opened or read"
      continue
    }
    if (f ~ /\.css$/) {
      ncss++
      cssfile[ncss] = f
      csscontent[ncss] = content
    } else {
      scan_css(strip_css_comments(content, f, 1, "js"), f, 1, "js")
    }
  }

  # Uses in every discovered CSS file. Comments are not uses.
  for (ci = 1; ci <= ncss; ci++)
    scan_css(strip_css_comments(csscontent[ci], cssfile[ci], 1, "css"), cssfile[ci], 1, "css")

  # The reference page: HTML comments stripped, then walked tag by tag.
  html = strip_html_comments(readfile(page))
  n = length(html)
  i = 1
  tpl_depth = 0
  while (i <= n) {
    if (substr(html, i, 1) == "<" && substr(html, i + 1, 1) == "/" && substr(html, i + 2, 1) ~ /[A-Za-z]/) {
      # An end tag. The scan acts only on </template>: it closes inert
      # template content. The browser's end-tag name runs to the first
      # whitespace, "/", or ">" — every other character, "<" included, is
      # part of the name — so </template<script> is one end tag named
      # "template<script", matched by no element and ignored; the scan must
      # not read the tag inside it as markup. Consume the rest of the end
      # tag the way the tokenizer consumes attributes: a quoted value opens
      # only after "=" in attribute position, so a stray quote in a name or
      # an unquoted value is just a character there and cannot swallow a
      # later ">", and the tag ends at the first ">" outside any value.
      # Only a name that is exactly "template" closes one. An end tag that
      # never finishes runs to the end of the document with its value open:
      # the browser never emits the tag and loads nothing after it, so the
      # scan reports it and stops instead of degrading to text and counting
      # the swallowed markup.
      k = i + 2
      ename = ""
      while (k <= n) {
        c2 = substr(html, k, 1)
        if (c2 ~ /[[:space:]]/ || c2 == "/" || c2 == ">") break
        ename = ename c2
        k++
      }
      # Tokenizer states for the attributes after the end-tag name:
      # 0 before an attribute name, 1 in a name, 2 after a name, 3 before
      # a value, 4 in a "..." value, 5 in a '...' value, 6 in an unquoted
      # value, 7 after a quoted value. A quote opens a quoted value only
      # in state 3 (before a value); a quote in state 1 or 6 is a name or
      # value character too. "=" in states 1 or 2 moves to state 3; "=" in
      # state 0 is a parse error that starts a new attribute named "=" and
      # switches to the attribute-name state (HTML Standard 13.2.5.32-35:
      # before-attribute-name, attribute-name, after-attribute-name,
      # before-attribute-value), so it moves to state 1, not state 2.
      # That distinction is load-bearing for `</div = ="a>`: the first "="
      # starts a name, whitespace moves to after-name, the second "=" then
      # moves to before-value and the quote opens a "..." value that
      # swallows the following markup until its closing quote. Mapping
      # state 0 "=" to state 2 skipped the in-name step and closed the tag
      # at the first ">". A quote met in the first "=" name is a name
      # character, so </div ="a> is one end tag and the markup after it is
      # real. A matching quote in state 4 or 5 moves to state 7: a
      # non-whitespace, non-"/" character there reconsumes as a new name,
      # so an "=" after a quoted value starts a name rather than opening
      # another value.
      st = 0
      closed = 0
      while (k <= n) {
        c2 = substr(html, k, 1)
        if (st == 4) {
          if (c2 == "\"") st = 7
        } else if (st == 5) {
          if (c2 == "'") st = 7
        } else if (st == 6) {
          if (c2 ~ /[[:space:]]/) st = 0
          else if (c2 == ">") { closed = 1; k++; break }
        } else if (st == 3) {
          if (c2 ~ /[[:space:]]/) { }
          else if (c2 == "\"") st = 4
          else if (c2 == "'") st = 5
          else if (c2 == ">") { closed = 1; k++; break }
          else st = 6
        } else if (st == 2) {
          if (c2 ~ /[[:space:]]/) { }
          else if (c2 == "/") st = 0
          else if (c2 == "=") st = 3
          else if (c2 == ">") { closed = 1; k++; break }
          else st = 1
        } else if (st == 1) {
          if (c2 ~ /[[:space:]]/) st = 2
          else if (c2 == "/") st = 0
          else if (c2 == "=") st = 3
          else if (c2 == ">") { closed = 1; k++; break }
        } else if (st == 7) {
          if (c2 ~ /[[:space:]]/) st = 0
          else if (c2 == "/") st = 0
          else if (c2 == ">") { closed = 1; k++; break }
          else st = 1
        } else {
          if (c2 ~ /[[:space:]]/) { }
          else if (c2 == "/") { }
          else if (c2 == "=") st = 1
          else if (c2 == ">") { closed = 1; k++; break }
          else st = 1
        }
        k++
      }
      if (closed) {
        if (tolower(ename) == "template" && tpl_depth > 0) tpl_depth--
        i = k
      } else {
        print "PAGE_UNREC " page ":" line_of(html, i) " </" ename " end tag is never finished"
        i = n + 1
      }
      continue
    }
    if (substr(html, i, 1) != "<") {
      # Text between tags is still page content: a var() left in text
      # (e.g. after a </style> inside a CSS string closes the style
      # element, or inside a non-raw element such as <style.widget>)
      # is a use the scan must see. Scan the whole run as raw JS text,
      # where strings do not hide a use. Raw-text elements never reach
      # here: their content is consumed by their own branches below.
      txt_end = i
      while (txt_end <= n && substr(html, txt_end, 1) != "<") txt_end++
      scan_css(substr(html, i, txt_end - i), page, line_of(html, i), "js")
      i = txt_end
      continue
    }
    if (substr(html, i + 1, 1) !~ /[A-Za-z]/) { i++; continue }
    # The start-tag name runs to the first whitespace, "/", or ">" — the way
    # the tokenizer's tag name state reads it, appending every other character
    # to the name. "<link.foo" is one tag named "link.foo", not a <link>
    # carrying attributes: reading the name only over [A-Za-z0-9-] would see
    # "link", count its href as an asset, and pass check 8 while the browser
    # creates an unknown element and loads nothing. The end-tag name above is
    # read over the same boundary.
    j = i + 1
    name = ""
    while (j <= n) {
      c = substr(html, j, 1)
      if (c ~ /[[:space:]]/ || c == "/" || c == ">") break
      name = name c
      j++
    }
    # The tag region (what parse_attrs sees) starts here, after the name;
    # attribute positions are relative to it. It is collected verbatim
    # (the terminating ">" itself is not appended, as before) through the
    # same attribute-position state machine as the pre-pass and the end-tag
    # walker above: 0 before a name, 1 in a name, 2 after a name, 3 before
    # a value, 4 in a "..." value, 5 in a '...' value, 6 in an unquoted
    # value, 7 after a quoted value. A quote opens a quoted value only in
    # state 3, so a quote in a name or an unquoted value — including one
    # after a second "=" inside that value, as in data-x=foo=bar"baz —
    # cannot open a phantom value and swallow the markup after the tag.
    # "=" in state 0 starts a name; "=" in states 1 or 2 moves to state 3.
    # A ">" outside states 4 and 5 ends the tag, in state 3 too; only a
    # quoted state skips ">" as a terminator.
    tagbase = j
    tag = ""
    st = 0
    terminated = 0
    while (j <= n) {
      c = substr(html, j, 1)
      if (st == 4) {
        tag = tag c
        j++
        if (c == "\"") st = 7
        continue
      }
      if (st == 5) {
        tag = tag c
        j++
        if (c == "'") st = 7
        continue
      }
      if (c == ">") { terminated = 1; j++; break }
      if (st == 6) {
        if (c ~ /[[:space:]]/) st = 0
      } else if (st == 3) {
        if (c ~ /[[:space:]]/) { }
        else if (c == "\"") st = 4
        else if (c == "'") st = 5
        else st = 6
      } else if (st == 2) {
        if (c ~ /[[:space:]]/) { }
        else if (c == "/") st = 0
        else if (c == "=") st = 3
        else st = 1
      } else if (st == 1) {
        if (c ~ /[[:space:]]/) st = 2
        else if (c == "/") st = 0
        else if (c == "=") st = 3
      } else if (st == 7) {
        if (c ~ /[[:space:]]/) st = 0
        else if (c == "/") st = 0
        else st = 1
      } else {
        if (c !~ /[[:space:]]/ && c != "/") st = 1
      }
      tag = tag c
      j++
    }
    if (!terminated) {
      print "PAGE_UNREC " page ":" line_of(html, i) " <" name " element is never closed"
      break
    }
    lname = tolower(name)
    if (lname == "template") {
      # Template content is inert: the parser files it into a DocumentFragment
      # and its link and script tags neither load nor run. Track the depth so
      # check 8 does not count them. The content itself still scans for class
      # and token uses — a clone would activate them, so a name used there
      # must still be defined.
      tpl_depth++
      tplpos[tpl_depth] = i
    }
    # Attributes first — a raw-text element's tag still carries them (the
    # <script src> that loads theme.js is one).
    count = parse_attrs(tag)
    # Per-tag asset state. A <link> loads a stylesheet only when its rel
    # says stylesheet, its media lets the CSS apply, and its href is exactly
    # the shipped asset's path; a <script> loads theme.js only when it
    # executes (its type is not a data block and it is not nomodule) and its
    # src is exactly that path. A value that merely contains the path does not
    # resolve to the asset ("../design/tokens.css.missing"), and a link whose
    # rel is not stylesheet, whose media never applies, or whose script never
    # executes does not carry the asset — none of them count, so check 8 fails
    # closed. When an attribute repeats, the browser keeps the first
    # occurrence, so the first one wins.
    tag_rel = ""
    tag_rel_seen = 0
    tag_href = ""
    tag_src = ""
    tag_media = ""
    tag_type = ""
    has_href = 0
    has_src = 0
    has_media = 0
    has_type = 0
    has_nomodule = 0
has_disabled = 0
    has_integrity = 0
    has_base_href = 0
    for (k = 1; k <= count; k++) {
      an = tolower(ATTR_NAME[k])
      if (an == "class") {
        # The browser HTML-decodes attribute values; the scan reads them
        # raw, and an ampersand can begin a character reference that hides
        # or invents an ms-* name (&#109;s-x is ms-x to the browser). The
        # scan does not decode character references, so it reports any
        # ampersand instead of guessing which classes the browser sees.
        if (index(ATTR_VAL[k], "&") > 0) {
          print "PAGE_UNREC " page ":" line_of(html, tagbase + ATTR_VPOS[k] - 1) " a class attribute value carries an ampersand the scan cannot interpret"
          continue
        }
        # Token by token: a substring like not-ms-x is not the ms-x class.
        ncls = split(ATTR_VAL[k], classes, /[[:space:]]+/)
        for (m = 1; m <= ncls; m++) {
          if (classes[m] ~ /^ms-/ && !(classes[m] in classloc)) {
            classloc[classes[m]] = page ":" line_of(html, tagbase + ATTR_VPOS[k] - 1)
            seen_class[classes[m]] = 1
          }
        }
      } else if (an == "style") {
        # An inline style attribute is CSS, but its value is HTML-decoded
        # first: an ampersand can begin a character reference that changes
        # the CSS the browser parses (v&#97;r( is var( to the browser). The
        # scan does not decode character references, so it reports any
        # ampersand instead of guessing which CSS the browser sees.
        if (index(ATTR_VAL[k], "&") > 0) {
          print "PAGE_UNREC " page ":" line_of(html, tagbase + ATTR_VPOS[k] - 1) " a style attribute value carries an ampersand the scan cannot interpret"
          continue
        }
        # The var() uses count.
        sbase = (ATTR_VPOS[k] > 0) ? line_of(html, tagbase + ATTR_VPOS[k] - 1) : line_of(html, i)
        scan_css(strip_css_comments(ATTR_VAL[k], page, sbase, "css"), page, sbase, "css")
      } else if (lname == "link" && an == "rel") {
        if (!tag_rel_seen) { tag_rel = ATTR_VAL[k]; tag_rel_seen = 1 }
      } else if (lname == "link" && an == "href") {
        if (!has_href) { tag_href = ATTR_VAL[k]; has_href = 1 }
      } else if (lname == "link" && an == "media") {
        if (!has_media) { tag_media = ATTR_VAL[k]; has_media = 1 }
      } else if (lname == "link" && an == "disabled") {
        has_disabled = 1
      } else if (an == "integrity") {
        has_integrity = 1
      } else if (lname == "script" && an == "src") {
        if (!has_src) { tag_src = ATTR_VAL[k]; has_src = 1 }
      } else if (lname == "script" && an == "type") {
        if (!has_type) { tag_type = ATTR_VAL[k]; has_type = 1 }
      } else if (lname == "script" && an == "nomodule") {
        has_nomodule = 1
      } else if (lname == "base" && an == "href") {
        has_base_href = 1
      }
    }
    # The asset verdicts, after the attribute loop: rel, href, and media must
    # agree within one <link>, and src, type, and nomodule within one
    # <script>. The href or src must be exactly the page-relative path of the
    # shipped asset — the page is reference/index.html, so the assets sit one
    # directory up. Any other spelling (a suffix, a query, another case, a
    # normalized detour) does not match this exact path and is not counted, so
    # check 8 fails closed on it. A tag that names the path but does not carry
    # the asset also does not count: a <link> whose rel is not stylesheet or
    # whose media never applies (media_applies), and a <script> whose type is a
    # data block or that is nomodule (script_executes) — the browser fetches
    # neither the CSS nor the script, so the page never gets the styles or the
    # behavior. Template content is inert: a link or script tag inside a
    # <template> does not load, so it never counts toward check 8. A stylesheet
    # the page loads also feeds the defined-class set, mapped to its design/
    # path; the set is built after the walk, and an href that maps to no
    # discovered file simply adds no definitions.
    if (tpl_depth == 0) {
      if (lname == "link" && !has_disabled && !has_integrity && has_href && rel_is_stylesheet(tag_rel) &&
          link_media_applies(has_media, tag_media)) {
        if (tag_href == "../design/tokens.css") asset["tokens"] = 1
        if (tag_href == "../design/primitives.css") asset["primitives"] = 1
        if (substr(tag_href, 1, 10) == "../design/")
          loadedcss["design/" substr(tag_href, 11)] = 1
      }
      if (lname == "script" && has_src && !has_integrity && tag_src == "../design/theme.js" &&
          script_executes(has_type, tag_type, has_nomodule)) asset["theme"] = 1
    }
    # A <base href> element sets the document base URL the browser parses
    # the page's relative URLs against — the asset hrefs and the
    # loaded-stylesheet mapping above included — so the literal comparisons
    # no longer describe what loads. The scan does not model parse-time URL
    # resolution, so it reports the element instead of guessing. It fires on
    # template content too: the walk scans template uses because a clone
    # would activate them, and a cloned base element would set the base URL
    # the same way. A <base> without href sets no base URL (HTML Standard
    # 4.2.3: the frozen base URL comes from the first base element with an
    # href content attribute) and does not fire.
    if (has_base_href)
      print "PAGE_UNREC " page ":" line_of(html, i) " a <base href> element changes how the browser resolves the page's relative URLs, so the scan cannot verify the asset wiring"
    # Raw-text elements: their content is text, not markup — not even
    # comments. Skip past the matching close tag. A close tag is </lname
    # followed by a boundary — whitespace, /, or > — the way a browser
    # tokenizes it: </scriptx> does not close the element (the tag name keeps
    # going), so the scan must not stop at it and read the rest of the script
    # text, fake asset tags included, as markup. The set is every element
    # whose content the HTML tokenizer treats as text: script, textarea,
    # title, xmp, iframe, noembed, noframes, and noscript (raw text with
    # scripting enabled, the stance this page and the evidence browser take).
    if (lname == "script") {
      # Script content follows the script-data states: a </script>
      # inside a double-escaped region does not end the script, so
      # the state-aware close search bounds the content, not the
      # first </script>.
      cpos = find_script_close(html, j)
      if (cpos == 0) {
        print "PAGE_UNREC " page ":" line_of(html, i) " <script element is never closed"
        break
      }
      gt = index(substr(html, cpos), ">")
      if (gt == 0) {
        print "PAGE_UNREC " page ":" line_of(html, i) " <script close tag is never finished"
        break
      }
      # A script the browser runs can carry CSS in its strings: an inline
      # assignment like element.style.color = "var(--ms-x)" is a token use
      # the page makes, so its content is scanned for var() the way a
      # discovered design .js file is. A script with a src attribute is
      # skipped: the spec fetches the script from the URL instead of using
      # the element's child text as the script content, so the browser never
      # runs the inline text (the fetched file is scanned as a design .js
      # file). A script that never runs in the reference environment — a data
      # block, or nomodule — carries data, not code: no use hides in its
      # text. Template content is scanned too: a clone activates the script,
      # the same reason its classes are.
      if (!has_src && script_executes(has_type, tag_type, has_nomodule)) {
        sbase = line_of(html, j)
        script_content = substr(html, j, cpos - j)
        # Double-escaped content is HTML markup in script data, not JS
        # strip_css_comments can model (see script_has_double_escape):
        # scan it raw, where strings do not hide a use. Other script
        # content keeps the JS stripping (comments and regex interiors
        # are not uses).
        if (script_has_double_escape(script_content))
          scan_css(script_content, page, sbase, "js")
        else
          scan_css(strip_css_comments(script_content, page, sbase, "js"), page, sbase, "js")
      }
      i = cpos + gt
      continue
    }
    if (lname == "textarea" || lname == "title" ||
        lname == "xmp" || lname == "iframe" || lname == "noembed" ||
        lname == "noframes" || lname == "noscript") {
      cpos = find_raw_close(html, j, lname)
      if (cpos == 0) {
        print "PAGE_UNREC " page ":" line_of(html, i) " <" lname " element is never closed"
        break
      }
      gt = index(substr(html, cpos), ">")
      if (gt == 0) {
        print "PAGE_UNREC " page ":" line_of(html, i) " <" lname " close tag is never finished"
        break
      }
      # <noscript> content is raw text when scripting is enabled: a
      # <style> inside it opens no style block, so its content stays
      # raw and a var() in it is a use. Scan it as raw JS text, where
      # strings do not hide a use.
      if (lname == "noscript")
        scan_css(substr(html, j, cpos - j), page, line_of(html, j), "js")
      i = cpos + gt
      continue
    }
    # <plaintext> has no close tag: the browser consumes the rest of the
    # document as text. Nothing after it can be verified and nothing after
    # it loads, so report it when anything follows and stop.
    if (lname == "plaintext") {
      # <plaintext> consumes the rest of the document as text: a
      # </plaintext> inside it is text, not a close tag. The remainder
      # is still page content, so scan it as raw JS text (strings do
      # not hide a use) before reporting it as unverifiable markup.
      scan_css(substr(html, j), page, line_of(html, j), "js")
      if (substr(html, j) ~ /[^[:space:]]/)
        print "PAGE_UNREC " page ":" line_of(html, i) " <plaintext> consumes the rest of the document as text the scan cannot verify"
      i = n + 1
      continue
    }
    # A <style> element's content is CSS: scan it, then skip past it. The
    # content is raw text to the HTML tokenizer, so the pre-pass kept it
    # whole: a <!-- or --> inside is a CDO/CDC token the CSS parser ignores
    # at the top level, not an HTML comment, and the rules between them are
    # real CSS the scan must see. The close tag is boundary-aware like every
    # other raw-text element's.
    if (lname == "style") {
      cpos = find_raw_close(html, j, "style")
      if (cpos == 0) {
        print "PAGE_UNREC " page ":" line_of(html, i) " <style element is never closed"
        break
      }
      gt = index(substr(html, cpos), ">")
      if (gt == 0) {
        print "PAGE_UNREC " page ":" line_of(html, i) " <style close tag is never finished"
        break
      }
      sbase = line_of(html, j)
      scan_css(strip_css_comments(substr(html, j, cpos - j), page, sbase, "css"), page, sbase, "css")
      i = cpos + gt
      continue
    }
    i = j
  }
  if (tpl_depth > 0)
    print "PAGE_UNREC " page ":" line_of(html, tplpos[tpl_depth]) " <template element is never closed"

  # The defined-class set: .ms-* selectors in the shipped CSS (the rule the
  # previous grep used, comments included), across every discovered CSS file,
  # plus the owner of each class. The loaded subset — the files the page
  # links — is what a class used on the page must resolve against: a class
  # defined only in a file the page does not link has no styles on the page,
  # so check 8 reports it as unloaded. The name class carries non-ASCII bytes
  # too, the way the token read does.
  for (ci = 1; ci <= ncss; ci++) {
    f = cssfile[ci]
    cc = blank_css_strings(strip_css_comments(csscontent[ci], cssfile[ci], 1, "css"))
    # Only a .ms- name in selector position counts: top level, or
    # inside an at-rule block (@media, @supports, ...). A name inside
    # a rule block is a declaration value, not a selector, so it
    # must not satisfy class closure. Strings are blanked and
    # comments stripped, so braces here are structural.
    depth = 0
    lastbrace = 0
    for (ci2 = 1; ci2 <= length(cc); ci2++) {
      ch = substr(cc, ci2, 1)
      if (ch == "{") {
        prelude = substr(cc, lastbrace + 1, ci2 - lastbrace - 1)
        sub(/^[[:space:]]*/, "", prelude)
        depth++
        blk[depth] = (substr(prelude, 1, 1) == "@") ? "at" : "rule"
        lastbrace = ci2
      } else if (ch == "}") {
        if (depth > 0) depth--
        lastbrace = ci2
      } else if (ch == "." && (depth == 0 || blk[depth] == "at") && substr(cc, ci2 + 1, 3) == "ms-") {
      if (index(substr(cc, lastbrace + 1, ci2 - lastbrace - 1), "@") > 0) continue
        nm = "ms-"
        k = ci2 + 4
        while (k <= length(cc) && (substr(cc, k, 1) ~ /[A-Za-z0-9_-]/ || substr(cc, k, 1) ~ /[^\000-\177]/)) { nm = nm substr(cc, k, 1); k++ }
        classdef[nm] = 1
        classowner[nm SUBSEP f] = 1
        if (f in loadedcss) classdef_loaded[nm] = 1
      }
    }
  }

  # Verdicts. The missing families are sorted by name so the failure message
  # is deterministic; the rest follow in scan order.
  mt = 0
  for (tn in seen_use)
    if (!(tn in defined)) { mt++; miss_t[mt] = tn }
  isort(miss_t, mt)
  for (i = 1; i <= mt; i++)
    print "TOKEN_MISSING " miss_t[i] " " useloc[miss_t[i]]
  mc = 0
  for (cn in seen_class)
    if (!(cn in classdef)) { mc++; miss_c[mc] = cn }
  isort(miss_c, mc)
  for (i = 1; i <= mc; i++)
    print "CLASS_MISSING " miss_c[i] " " classloc[miss_c[i]]
  # A class defined in the shipped CSS but in no file the page loads has no
  # styles on the page: report it with the files that define it, so the gate
  # fails on the wiring instead of passing the class unstyled.
  mu = 0
  for (cn in seen_class)
    if ((cn in classdef) && !(cn in classdef_loaded)) { mu++; unl_c[mu] = cn }
  isort(unl_c, mu)
  for (i = 1; i <= mu; i++) {
    cn = unl_c[i]
    detail = ""
    for (ci = 1; ci <= ncss; ci++)
      if ((cn SUBSEP cssfile[ci]) in classowner)
        detail = detail (detail == "" ? "" : ", ") cssfile[ci]
    print "CLASS_UNLOADED " cn " " classloc[cn] " " detail
  }
  split("tokens primitives theme", aorder, " ")
  for (i = 1; i <= 3; i++)
    if (aorder[i] in asset)
      print "ASSET " aorder[i]
}
AWK
)"; then
  fail "the design/reference scan failed to run"
fi

# A design file the scan cannot read could hide a var() use from checks 6 and
# 7, so it fails here instead of degrading to a partial scan.
if grep -q '^DESIGN_UNREC ' <<<"$scan"; then
  fail "design/ carries a file the scan cannot read:
$(grep '^DESIGN_UNREC ' <<<"$scan" | sed 's/^DESIGN_UNREC //')"
fi

# 6. Token closure: every --ms-* custom property used in the shipped CSS or
#    the reference page — inline style attributes, the page's style block, and
#    the strings of an inline script the browser runs included — is defined in
#    design/tokens.css.
if grep -q '^TOKEN_MISSING ' <<<"$scan"; then
  fail "undefined tokens used:
$(grep '^TOKEN_MISSING ' <<<"$scan" | sed -E 's/^TOKEN_MISSING ([^ ]+) (.*)$/\1 (\2)/')"
fi
if grep -q '^TOKEN_UNREC ' <<<"$scan"; then
  fail "the token check cannot extract these var() references:
$(grep '^TOKEN_UNREC ' <<<"$scan" | sed 's/^TOKEN_UNREC //')"
fi
ok "all --ms-* tokens used are defined in tokens.css"

# 7. Class closure: every ms-* class used in the reference page is defined in
#    design/ CSS (the page's demo-* classes are intentionally out of scope).
#    Markup the scan cannot read fails here too — the class and asset verdicts
#    come from the same pass, and a <base href> element, which would change
#    how the browser resolves the page's URLs, fails here.
if grep -q '^CLASS_MISSING ' <<<"$scan"; then
  fail "ms-* classes used in reference/index.html but not defined in design/:
$(grep '^CLASS_MISSING ' <<<"$scan" | sed -E 's/^CLASS_MISSING ([^ ]+) (.*)$/\1 (\2)/')"
fi
if grep -q '^PAGE_UNREC ' <<<"$scan"; then
  fail "reference page has markup the scan cannot verify:
$(grep '^PAGE_UNREC ' <<<"$scan" | sed 's/^PAGE_UNREC //')"
fi
ok "all ms-* classes used in the reference page are defined"

# 8. The reference page loads the shipped assets: each one must be carried by
#    a real <link rel="stylesheet" href> or <script src> attribute whose value
#    is exactly the page-relative path of the shipped file, and the browser
#    must actually apply or run it. A path that only occurs in text — an HTML
#    comment, prose, a script string — does not count, and neither does a value
#    that merely contains the path ("...css.missing"), a link that does not
#    apply CSS (no rel="stylesheet", or a media query that never matches the
#    page), a script that never executes (a data-block type, or nomodule in
#    a module-supporting browser), or a tag whose name is not exactly link or
#    script — <link.foo> is an unknown element, not a <link>, and loads
#    nothing. A page carrying a <base href> element fails
#    the scan at check 7 before this check runs: the browser would resolve
#    these paths against the base, not the page. The page's class wiring is
#    verified here too, after the asset verdicts: a class used on the page must
#    be defined in CSS the page loads. A class defined only in a design CSS
#    file the page does not link — or links only behind a media query that does
#    not apply — has no styles on the page, so it fails here, after the asset
#    greps, so a page missing asset tags still reports the asset failure first.
for pair in tokens:design/tokens.css primitives:design/primitives.css theme:design/theme.js; do
  grep -q "^ASSET ${pair%%:*}$" <<<"$scan" ||
    fail "reference page does not load ${pair#*:}"
done
if grep -q '^CLASS_UNLOADED ' <<<"$scan"; then
  fail "ms-* classes used in the reference page are defined only in design CSS the page does not load:
$(grep '^CLASS_UNLOADED ' <<<"$scan" | sed -E 's/^CLASS_UNLOADED ([^ ]+) ([^ ]+) (.*)$/\1 (\2) defined in \3/')"
fi
ok "reference page loads the shipped assets"

# 9. The reference page's shell version labels match version.txt. The
#    ms-shell-meta labels in the page header (desktop bar and collapsed mobile
#    nav) carry the current version by hand; a release bumps version.txt and
#    these labels must follow. Every element whose class list carries the
#    ms-shell-meta token must read v<version> exactly, and the page must carry
#    at least one — a missing or blanked-out label is a failure, not a pass.
#    The awk pass reads the markup the way a browser would, not the way one
#    regex happens to match: comments are stripped first (a commented-out
#    label is not a label), tags may span lines and carry any attributes, the
#    class list is matched token by token, and script/style content is text,
#    not markup. A label element the scan cannot read as plain text —
#    self-closing, nested, or unclosed — is reported as unrecognized markup,
#    so markup drift fails the gate instead of slipping past it.
#    tests/validate-shell-version.test.js is the regression coverage.
expected_label="v$(tr -d '[:space:]' < version.txt)"
label_verdict="$(awk -v page=reference/index.html -v expected="$expected_label" -f - <<'AWK' || true
# Strip HTML comments, keeping every newline inside them so reported line
# numbers stay file-absolute.
function strip_comments(html,   out, i, n, seg, end, span, k, c, nl) {
  out = ""
  n = length(html)
  i = 1
  while (i <= n) {
    seg = index(substr(html, i), "<!--")
    if (seg == 0) {
      out = out substr(html, i)
      break
    }
    out = out substr(html, i, seg - 1)
    i = i + seg + 3
    end = index(substr(html, i), "-->")
    if (end == 0) break
    span = substr(html, i, end + 2)
    k = gsub(/\n/, "\n", span)
    nl = ""
    for (c = 0; c < k; c++) nl = nl "\n"
    out = out nl
    i = i + end + 2
  }
  return out
}

function trim(s) {
  gsub(/^[[:space:]]+/, "", s)
  gsub(/[[:space:]]+$/, "", s)
  return s
}

# 1-based line number of byte position pos in html.
function line_of(html, pos,   c, k) {
  k = 1
  for (c = 1; c < pos; c++)
    if (substr(html, c, 1) == "\n") k++
  return k
}

# Parse a tag's attribute region into the parallel arrays ATTR_NAME[] and
# ATTR_VAL[]; return the count. Quoted values are consumed whole, so a quote
# inside a value cannot end an attribute or fake a later one.
function parse_attrs(tag,   i, L, c, name, val, q, start, count) {
  count = 0
  i = 1
  L = length(tag)
  while (i <= L) {
    c = substr(tag, i, 1)
    if (c !~ /[A-Za-z_:]/) { i++; continue }
    name = ""
    while (i <= L && substr(tag, i, 1) ~ /[A-Za-z0-9_:.-]/) {
      name = name substr(tag, i, 1)
      i++
    }
    while (i <= L && substr(tag, i, 1) ~ /[[:space:]]/) i++
    val = ""
    if (i <= L && substr(tag, i, 1) == "=") {
      i++
      while (i <= L && substr(tag, i, 1) ~ /[[:space:]]/) i++
      if (i <= L && (substr(tag, i, 1) == "\"" || substr(tag, i, 1) == "'")) {
        q = substr(tag, i, 1)
        i++
        start = i
        while (i <= L && substr(tag, i, 1) != q) i++
        val = substr(tag, start, i - start)
        if (i <= L) i++
      } else {
        start = i
        while (i <= L && substr(tag, i, 1) !~ /[[:space:]]/) i++
        val = substr(tag, start, i - start)
      }
    }
    count++
    ATTR_NAME[count] = name
    ATTR_VAL[count] = val
  }
  return count
}

# True when the tag's class attribute lists the exact token ms-shell-meta.
function has_label_class(tag,   k, count, j, ncls, classes) {
  count = parse_attrs(tag)
  for (k = 1; k <= count; k++) {
    if (tolower(ATTR_NAME[k]) != "class") continue
    ncls = split(ATTR_VAL[k], classes, /[[:space:]]+/)
    for (j = 1; j <= ncls; j++)
      if (classes[j] == "ms-shell-meta") return 1
  }
  return 0
}

BEGIN {
  html = ""
  while ((getline line < page) > 0) html = html line "\n"
  close(page)
  html = strip_comments(html)
  n = length(html)
  i = 1
  while (i <= n) {
    if (substr(html, i, 1) != "<" || substr(html, i + 1, 1) !~ /[A-Za-z]/) {
      i++
      continue
    }
    # An element tag: name, then the attribute region up to the ">". Quoted
    # values are skipped whole, so a ">" inside one does not end the tag and
    # a tag may span lines.
    j = i + 1
    name = ""
    # A tag name runs until whitespace, "/", or ">" — the tokenizer's
    # tag-name state — so <script.widget> and <style.widget> keep their
    # full names and are not the raw-text elements script/style.
    while (j <= n && !(substr(html, j, 1) ~ /[[:space:]]/ || substr(html, j, 1) == "/" || substr(html, j, 1) == ">")) {
      name = name substr(html, j, 1)
      j++
    }
    tag = ""
    self_closing = 0
    while (j <= n) {
      c = substr(html, j, 1)
      if (c == "\"" || c == "'") {
        tag = tag c
        j++
        while (j <= n) {
          tag = tag substr(html, j, 1)
          if (substr(html, j, 1) == c) { j++; break }
          j++
        }
        continue
      }
      if (c == ">") {
        if (length(tag) > 0 && substr(tag, length(tag), 1) == "/") self_closing = 1
        j++
        break
      }
      tag = tag c
      j++
    }
    if (j > n) break
    # Raw-text elements: their content is text, not markup — not even
    # comments. Skip past the matching close tag.
    lname = tolower(name)
    if (lname == "script" || lname == "style" || lname == "textarea" || lname == "title") {
      k = index(tolower(substr(html, j)), "</" lname)
      if (k == 0) break
      gt = index(substr(html, j + k - 1), ">")
      if (gt == 0) break
      i = j + k + gt - 1
      continue
    }
    if (!has_label_class(tag)) { i = j; continue }
    n_lab++
    if (self_closing) {
      unrec = unrec sprintf(" <self-closing %s element, line %d>", name, line_of(html, i))
      i = j
      continue
    }
    # A label's content is plain text up to the next "<", then its close tag.
    # Anything else — nested elements, a missing or mismatched close tag — is
    # markup this check cannot read as a version.
    textstart = j
    while (j <= n && substr(html, j, 1) != "<") j++
    text = substr(html, textstart, j - textstart)
    if (substr(html, j, 2) == "</") {
      k = index(substr(html, j), ">")
      if (k > 0 && tolower(trim(substr(html, j + 2, k - 3))) == tolower(name)) {
        j = j + k
        t = trim(text)
        if (t != expected)
          bad = bad sprintf(" <line %d> <%s> reads \"%s\"", line_of(html, i), name, t)
        i = j
        continue
      }
    }
    unrec = unrec sprintf(" <line %d> <%s> has no plain-text version content", line_of(html, i), name)
    i = j
  }
  if (n_lab == 0) print "NO_LABELS"
  else if (unrec != "") print "UNRECOGNIZED" unrec
  else if (bad != "") print "MISMATCH" bad
  else print "OK"
}
AWK
)"
case "$label_verdict" in
  OK) ok "reference page shell version labels match version.txt" ;;
  NO_LABELS) fail "reference/index.html has no ms-shell-meta version label" ;;
  UNRECOGNIZED*)
    fail "reference page has ms-shell-meta label markup the version check cannot verify (expected $expected_label):
${label_verdict#UNRECOGNIZED }"
    ;;
  MISMATCH*)
    fail "reference page shell version label(s) do not match version.txt (expected $expected_label):
${label_verdict#MISMATCH }"
    ;;
  *) fail "shell version label check produced an unexpected result: $label_verdict" ;;
esac

# 10. License is AGPL-3.0.
head -1 LICENSE | grep -q 'GNU AFFERO GENERAL PUBLIC LICENSE' ||
  fail "LICENSE is not the AGPL text"
ok "LICENSE is AGPL-3.0"

# 11. theme.js syntax (node is preinstalled on CI runners; optional locally).
if command -v node > /dev/null 2>&1; then
  node --check design/theme.js || fail "design/theme.js has a syntax error"
  ok "theme.js syntax"
else
  echo "warn: node not found; skipping theme.js syntax check"
fi

# 12. Regression tests (node:test, zero dependencies; same node availability
#     rule as check 11. CI runs these as a hard gate either way.)
if command -v node > /dev/null 2>&1; then
  node --test tests/*.test.js || fail "regression tests failed"
  ok "regression tests"
else
  echo "warn: node not found; skipping regression tests"
fi

echo "All checks passed."
