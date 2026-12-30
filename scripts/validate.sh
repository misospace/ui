#!/usr/bin/env bash
#
# CI-equivalent checks for misospace/ui. Mirrors .github/workflows/ci.yaml.
# Dependency-free: bash + grep/sed/sort/comm/awk/find; the JSON/version checks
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
function strip_comments(css,   out, n, lines, i, line, s, d, in_c) {
  n = split(css, lines, "\n")
  out = ""
  in_c = 0
  for (i = 1; i <= n; i++) {
    line = lines[i]
    s = ""
    while (length(line) > 0) {
      if (in_c) {
        d = index(line, "*/")
        if (d == 0) {
          line = ""
        } else {
          line = substr(line, d + 2)
          in_c = 0
        }
      } else {
        d = index(line, "/*")
        if (d == 0) {
          s = s line
          line = ""
        } else {
          s = s substr(line, 1, d - 1)
          line = substr(line, d + 2)
          in_c = 1
        }
      }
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

# 6. Token closure: every --ms-* custom property used anywhere in design/ or
#    the reference page is defined in design/tokens.css. CSS files under
#    design/ are scanned string-aware (misospace/ui#54): a var() inside a
#    quoted CSS string is string content, not a use, so
#    content: "var(--ms-x)" does not name a token. The awk pass drops
#    /* */ comments and quoted strings (a backslash escapes the next
#    character, so an escaped quote does not end a string; an unescaped
#    CSS newline (LF, CR, or FF, with CRLF counting as one) ends a
#    string as a bad-string, while a backslash-newline line
#    continuation, including backslash-CRLF, keeps it open; outside
#    strings and comments a
#    backslash likewise consumes the next character, so \" opens no
#    string and \\ still lets a following quote open one) and emits
#    every other character. Comments and strings are tracked together,
#    so a quote inside a comment opens no string and a /* inside a
#    string starts no comment. CSS inside <style>...</style> blocks in
#    every *.html file under reference/ uses the same awk pass (mode
#    html, case-insensitive tags with attributes allowed, CSS state
#    reset at </style>); the pass reads the whole file before scanning,
#    so a <style> or </style> tag may span lines. Outside <style>, a
#    tag is recognised only in markup context: <!-- --> comments are
#    skipped whole, other tags are consumed whole (quoted attribute
#    values included, so a <style> inside an attribute value opens
#    nothing), tag names are read whole (up to whitespace, "/", or
#    ">", so <script.widget> is not the raw-text element script),
#    and script/textarea/title/xmp/iframe/noembed/noframes/
#    plaintext/noscript content is raw text, so a <style> inside it
#    opens nothing. Script content follows the HTML script-data
#    states: <!-- enters the escaped state, a <script> open tag there
#    enters the double-escaped state, </script> in the double-escaped
#    state returns to the escaped state as soon as whitespace, "/",
#    or ">" follows the name (the remainder is rescanned as script
#    data, not consumed as an end tag; only </script> in the escaped
#    or plain state ends the script), and --> in either escaped state
#    returns to plain script data. Plaintext never ends, so a
#    </plaintext> inside it is text, not a close tag. An
#    unterminated comment or tag leaves the remainder raw, so a var()
#    after it is not stripped. All other reference content -- scripts,
#    inline style="..." attributes, non-HTML files -- and design/*.js
#    stay raw, since JS strings can carry CSS the browser applies.
#    Discovery mirrors check 5. A per-file scan that cannot read its
#    file fails the check: grep exit 1 (no match) is the only allowed
#    non-zero status, so an awk/grep/sed/sort read or scanner failure
#    is never treated as a file with no token uses.
css_strip_awk=$(cat <<'AWK'
function find_tag_end(s, start,   tag_end_j, tag_end_c, tag_end_q) {
  tag_end_j = start
  while (tag_end_j <= length(s)) {
    tag_end_c = substr(s, tag_end_j, 1)
    if (tag_end_c == "\"" || tag_end_c == "\047") {
      tag_end_q = tag_end_c
      tag_end_j++
      while (tag_end_j <= length(s) && substr(s, tag_end_j, 1) != tag_end_q) tag_end_j++
      if (tag_end_j <= length(s)) tag_end_j++
      continue
    }
    if (tag_end_c == ">") return tag_end_j
    tag_end_j++
  }
  return 0
}
function is_open_style(s, i,   nxt) {
  if (tolower(substr(s, i, 6)) != "<style") return 0
  nxt = substr(s, i + 6, 1)
  return nxt == "" || nxt ~ /[[:space:]]/ || nxt == ">" || nxt == "/"
}
function is_open_script(s, i,   nxt) {
  if (tolower(substr(s, i, 7)) != "<script") return 0
  nxt = substr(s, i + 7, 1)
  return nxt == "" || nxt ~ /[[:space:]]/ || nxt == ">" || nxt == "/"
}
function is_close_style(s, i,   nxt) {
  if (tolower(substr(s, i, 7)) != "</style") return 0
  nxt = substr(s, i + 7, 1)
  return nxt == "" || nxt ~ /[[:space:]]/ || nxt == ">" || nxt == "/"
}
function is_close_tag(s, i, name,   nxt) {
  if (tolower(substr(s, i, length(name) + 2)) != "</" name) return 0
  nxt = substr(s, i + length(name) + 2, 1)
  return nxt == "" || nxt ~ /[[:space:]]/ || nxt == ">" || nxt == "/"
}
function tag_name(s, i,   j, nm, c) {
  j = i + 1
  if (substr(s, j, 1) == "/") return ""
  nm = ""
  # A tag name runs until whitespace, "/", or ">" (the HTML tag-name
  # state), so <script.widget> and <script_widget> keep their full
  # names and are not mistaken for the raw-text element script.
  while (j <= length(s)) {
    c = substr(s, j, 1)
    if (c ~ /[[:space:]]/ || c == "/" || c == ">") break
    nm = nm c; j++
  }
  return tolower(nm)
}
function is_markup_start(s, i,   nxt) {
  if (i >= length(s)) return 0
  nxt = substr(s, i + 1, 1)
  return nxt ~ /[A-Za-z]/ || nxt == "!" || nxt == "?" || \
         (nxt == "/" && i + 1 < length(s) && substr(s, i + 2, 1) ~ /[A-Za-z]/)
}
function is_rawtext(name) {
  return name == "script" || name == "textarea" || name == "title" || \
         name == "xmp" || name == "iframe" || name == "noembed" || name == "noframes" || \
         name == "plaintext" || name == "noscript"
}
BEGIN { whole = "" }
{ whole = whole $0 "\n" }
END {
  in_comment = 0; in_string = ""; in_style = (mode == "html") ? 0 : 1
  rawtext = ""; script_escape = 0
  out = ""; i = 1; len = length(whole)
  while (i <= len) {
    if (!in_style) {
      if (rawtext != "") {
        if (rawtext == "plaintext") {
          # Plaintext state ends only at EOF: a </plaintext> is text.
          out = out substr(whole, i); break
        }
        if (rawtext == "script") {
          # Script data states (script_escape: 0 plain, 1 escaped,
          # 2 double-escaped). --> in either escaped state returns
          # to plain script data; <!-- in plain data enters the
          # escaped state; a <script> open tag in the escaped state
          # enters the double-escaped state; </script> ends the
          # script only from plain or escaped state, and returns
          # from double-escaped to escaped as soon as the name is
          # followed by whitespace, "/", or ">": the remainder is
          # script data, not an end tag, so only the name is
          # consumed and the delimiter is rescanned, letting a
          # following <script> re-enter double-escaped state.
          # All other bytes stay raw, so a <style> seen here opens
          # nothing.
          if (script_escape > 0 && substr(whole, i, 3) == "-->") {
            script_escape = 0; out = out "-->"; i += 3; continue
          }
          if (substr(whole, i, 1) == "<") {
            if (script_escape == 0 && substr(whole, i, 4) == "<!--") {
              script_escape = 1; out = out "<!--"; i += 4; continue
            }
            if (script_escape == 1 && is_open_script(whole, i)) {
              script_escape = 2
            } else if (is_close_tag(whole, i, "script")) {
              if (script_escape == 2) {
                out = out substr(whole, i, 8); script_escape = 1; i += 8; continue
              }
              tag_end = find_tag_end(whole, i + 1)
              if (tag_end > 0) {
                out = out substr(whole, i, tag_end - i + 1)
                rawtext = ""; script_escape = 0; i = tag_end + 1; continue
              }
              out = out substr(whole, i); break
            }
            out = out substr(whole, i, 1); i++; continue
          }
          out = out substr(whole, i, 1); i++; continue
        }
        if (substr(whole, i, 1) == "<" && is_close_tag(whole, i, rawtext)) {
          tag_end = find_tag_end(whole, i + 1)
          if (tag_end > 0) {
            out = out substr(whole, i, tag_end - i + 1)
            rawtext = ""; i = tag_end + 1; continue
          }
          out = out substr(whole, i); break
        }
        out = out substr(whole, i, 1); i++; continue
      }
      if (substr(whole, i, 4) == "<!--") {
        j = i + 4; end = 0
        while (j + 2 <= len) {
          if (substr(whole, j, 3) == "-->") { end = j; break }
          j++
        }
        if (end > 0) {
          out = out substr(whole, i, end - i + 3)
          i = end + 3; continue
        }
        out = out substr(whole, i); break
      }
      if (substr(whole, i, 1) == "<" && is_markup_start(whole, i)) {
        if (is_open_style(whole, i)) {
          tag_end = find_tag_end(whole, i + 6)
          if (tag_end > 0) {
            out = out substr(whole, i, tag_end - i + 1)
            in_style = 1; in_comment = 0; in_string = ""
            i = tag_end + 1; continue
          }
          out = out substr(whole, i); break
        }
        tag_end = find_tag_end(whole, i + 1)
        if (tag_end > 0) {
          out = out substr(whole, i, tag_end - i + 1)
          if (is_rawtext(tag_name(whole, i))) { rawtext = tag_name(whole, i); script_escape = 0 }
          i = tag_end + 1; continue
        }
        out = out substr(whole, i); break
      }
      out = out substr(whole, i, 1); i++; continue
    }
    # A style element is HTML raw text: the browser closes it at
    # </style> even inside a CSS string or comment, so this test
    # runs before the CSS string/comment state below.
    if (mode == "html" && substr(whole, i, 1) == "<" && is_close_style(whole, i)) {
      tag_end = find_tag_end(whole, i + 7)
      if (tag_end > 0) {
        out = out substr(whole, i, tag_end - i + 1)
        in_style = 0; in_comment = 0; in_string = ""
        i = tag_end + 1; continue
      }
      out = out substr(whole, i); break
    }
    c = substr(whole, i, 1)
    if (in_comment) {
      if (c == "*" && i < len && substr(whole, i + 1, 1) == "/") { in_comment = 0; i += 2 } else i++
      continue
    }
    if (in_string != "") {
      if (c == "\\") {
        # A backslash escapes the next character in CSS, but HTML
        # raw-text parsing ignores it: leave a < that opens a
        # </style> for the close test above.
        if (i < len && mode == "html" && substr(whole, i + 1, 1) == "<" && is_close_style(whole, i + 1)) { i++; continue }
        if (i < len) {
          # A backslash-CRLF continuation consumes the whole newline;
          # consuming only the CR would leave the LF to end the string.
          if (substr(whole, i + 1, 1) == "\r" && i + 1 < len && substr(whole, i + 2, 1) == "\n") i += 3
          else i += 2
        } else i++
        continue
      }
      if (c == "\n" || c == "\r" || c == "\f") {
        # CSS newlines are LF, CR, and FF; CRLF is a single newline.
        if (c == "\r" && i < len && substr(whole, i + 1, 1) == "\n") i += 2; else i++
        in_string = ""; continue
      }
      if (c == in_string) { in_string = ""; i++; continue }
      i++; continue
    }
    if (c == "/" && i < len && substr(whole, i + 1, 1) == "*") { in_comment = 1; i += 2; continue }
    if (c == "\"" || c == "\047") { in_string = c; i++; continue }
    if (c == "\\") {
      # As in strings: a backslash before a </style> does not hide
      # the end tag from HTML raw-text parsing.
      if (i < len && mode == "html" && substr(whole, i + 1, 1) == "<" && is_close_style(whole, i + 1)) { out = out c; i++; continue }
      if (i < len) { out = out c substr(whole, i + 1, 1); i += 2 } else { out = out c; i++ }
      continue
    }
    out = out c; i++
  }
  printf "%s", out
}
AWK
)
if ! design_css_files="$(find design -type f -iname '*.css' | LC_ALL=C sort)"; then
  fail "cannot list the CSS files under design/"
fi
if [ -z "$design_css_files" ]; then
  fail "no CSS files found under design/"
fi
if ! design_other_files="$(find design -type f ! -iname '*.css' | LC_ALL=C sort)"; then
  fail "cannot list the non-CSS files under design/"
fi
if ! reference_html_files="$(find reference -type f -iname '*.html' | LC_ALL=C sort)"; then
  fail "cannot list the HTML files under reference/"
fi
if [ -z "$reference_html_files" ]; then
  fail "no HTML files found under reference/"
fi
if ! reference_other_files="$(find reference -type f ! -iname '*.html' | LC_ALL=C sort)"; then
  fail "cannot list the non-HTML files under reference/"
fi
# Per-file scans append to temp files (not command substitutions) so
# fail() runs in this shell and PIPESTATUS can be checked immediately
# after each pipeline. grep exit 1 (no match) is allowed; every other
# non-zero status fails the check instead of passing as "no uses".
token_scan_dir="$(mktemp -d)" || fail "cannot create a temporary directory for the token scan"
trap 'rm -rf "$token_scan_dir"' EXIT
: > "$token_scan_dir/css_used"
: > "$token_scan_dir/other_used"
while IFS= read -r css_file; do
  [ -n "$css_file" ] || continue
  set +e
  awk -v mode=css "$css_strip_awk" "$css_file" | grep -oE 'var\(--ms-[A-Za-z0-9_-]+' | sed 's/^var(//' >> "$token_scan_dir/css_used"
  scan_statuses=("${PIPESTATUS[@]}")
  set -e
  if [ "${scan_statuses[0]}" -ne 0 ] || [ "${scan_statuses[2]}" -ne 0 ] || { [ "${scan_statuses[1]}" -ne 0 ] && [ "${scan_statuses[1]}" -ne 1 ]; }; then
    fail "cannot scan $css_file for --ms-* token uses (awk: ${scan_statuses[0]}, grep: ${scan_statuses[1]}, sed: ${scan_statuses[2]})"
  fi
done <<< "$design_css_files"
while IFS= read -r other_file; do
  [ -n "$other_file" ] || continue
  set +e
  grep -hoE 'var\(--ms-[A-Za-z0-9_-]+' "$other_file" >> "$token_scan_dir/other_used"
  grep_status=$?
  set -e
  if [ "$grep_status" -ne 0 ] && [ "$grep_status" -ne 1 ]; then
    fail "cannot scan $other_file for --ms-* token uses (grep: $grep_status)"
  fi
done <<< "$design_other_files"
while IFS= read -r html_file; do
  [ -n "$html_file" ] || continue
  set +e
  awk -v mode=html "$css_strip_awk" "$html_file" | grep -oE 'var\(--ms-[A-Za-z0-9_-]+' | sed 's/^var(//' >> "$token_scan_dir/other_used"
  scan_statuses=("${PIPESTATUS[@]}")
  set -e
  if [ "${scan_statuses[0]}" -ne 0 ] || [ "${scan_statuses[2]}" -ne 0 ] || { [ "${scan_statuses[1]}" -ne 0 ] && [ "${scan_statuses[1]}" -ne 1 ]; }; then
    fail "cannot scan $html_file for --ms-* token uses (awk: ${scan_statuses[0]}, grep: ${scan_statuses[1]}, sed: ${scan_statuses[2]})"
  fi
done <<< "$reference_html_files"
while IFS= read -r ref_file; do
  [ -n "$ref_file" ] || continue
  set +e
  grep -hoE 'var\(--ms-[A-Za-z0-9_-]+' "$ref_file" >> "$token_scan_dir/other_used"
  grep_status=$?
  set -e
  if [ "$grep_status" -ne 0 ] && [ "$grep_status" -ne 1 ]; then
    fail "cannot scan $ref_file for --ms-* token uses (grep: $grep_status)"
  fi
done <<< "$reference_other_files"
if ! css_used="$(LC_ALL=C sort -u "$token_scan_dir/css_used")"; then
  fail "cannot sort the scanned design CSS token uses"
fi
if ! other_used="$(LC_ALL=C sort -u "$token_scan_dir/other_used")"; then
  fail "cannot sort the scanned non-CSS token uses"
fi
rm -rf "$token_scan_dir"
trap - EXIT
# awk 'NF' drops the empty lines printf emits for an empty scan, so
# every stage of this pipeline must exit 0; pipefail makes any stage's
# failure fail the assignment instead of passing as an empty result.
if ! used_tokens="$(printf '%s\n' "$css_used" "$other_used" | sed 's/^var(//' | awk 'NF' | LC_ALL=C sort -u)"; then
  fail "cannot merge the scanned --ms-* token uses"
fi
defined_tokens="$(grep -hoE '^[[:space:]]*--ms-[A-Za-z0-9_-]+:' design/tokens.css | sed 's/^[[:space:]]*//; s/:$//' | LC_ALL=C sort -u)"
missing_tokens="$(comm -23 <(printf '%s\n' "$used_tokens") <(printf '%s\n' "$defined_tokens"))"
[ -z "$missing_tokens" ] || fail "undefined tokens used:
$missing_tokens"
ok "all --ms-* tokens used are defined in tokens.css"

# 7. Class closure: every ms-* class used in the reference page is defined in
#    design/ CSS (the page's demo-* classes are intentionally out of scope).
used_classes="$(grep -ohE 'class="[^"]*"' reference/index.html | grep -ohE '\bms-[A-Za-z0-9_-]+' | LC_ALL=C sort -u)"
defined_classes="$(grep -hoE '\.ms-[A-Za-z0-9_-]+' design/primitives.css design/tokens.css | sed 's/^\.//' | LC_ALL=C sort -u)"
missing_classes="$(comm -23 <(printf '%s\n' "$used_classes") <(printf '%s\n' "$defined_classes"))"
[ -z "$missing_classes" ] || fail "ms-* classes used in reference/index.html but not defined in design/:
$missing_classes"
ok "all ms-* classes used in the reference page are defined"

# 8. The reference page loads the shipped assets.
grep -q 'design/tokens.css' reference/index.html || fail "reference page does not load tokens.css"
grep -q 'design/primitives.css' reference/index.html || fail "reference page does not load primitives.css"
grep -q 'design/theme.js' reference/index.html || fail "reference page does not load theme.js"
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
    # A tag name runs until whitespace, "/", or ">" (the HTML tag-name
    # state), so <script.widget> is not the raw-text element script
    # and its content is markup, not text to skip.
    while (j <= n) {
      c = substr(html, j, 1)
      if (c ~ /[[:space:]]/ || c == "/" || c == ">") break
      name = name c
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
