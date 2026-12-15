#!/usr/bin/env bash
#
# CI-equivalent checks for misospace/ui. Mirrors .github/workflows/ci.yaml.
# Dependency-free: bash + grep/sed/sort/comm + python3 (stdlib only).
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
  LICENSE \
  version.txt \
  release-please-config.json \
  .release-please-manifest.json \
  renovate.json \
  .github/labels.yaml \
  scripts/validate.sh \
  scripts/release-assets.sh
do
  [ -f "$f" ] || fail "missing required file: $f"
done
ok "required files present"

# 2. JSON config files parse.
for f in release-please-config.json .release-please-manifest.json renovate.json; do
  python3 -m json.tool "$f" > /dev/null || fail "$f is not valid JSON"
done
ok "JSON files parse"

# 3. version.txt matches the release-please manifest (simple strategy keeps
#    these in sync; the release workflow also checks them against the tag).
version_txt="$(tr -d '[:space:]' < version.txt)"
manifest_version="$(python3 -c 'import json; print(json.load(open(".release-please-manifest.json"))["."])')"
[ "$version_txt" = "$manifest_version" ] ||
  fail "version.txt ($version_txt) does not match manifest ($manifest_version)"
ok "version.txt matches release-please manifest"

# 4. design/ is self-contained: no external resources, no network access,
#    no framework leakage. Consumers bundle these files offline.
if grep -RniE '@import|url\(|https?://' design/tokens.css design/primitives.css; then
  fail "design CSS references external resources"
fi
if grep -RniE 'fetch\(|XMLHttpRequest|import[ (]|require\(|document\.write|https?://' design/theme.js; then
  fail "design/theme.js reaches the network or uses dynamic loading"
fi
if grep -RniE 'tailwind|react|vue|angular|jquery|bootstrap' design/; then
  fail "design assets mention a frontend framework"
fi
ok "design assets are self-contained"

# 5. Token closure: every --ms-* custom property used anywhere in design/ or
#    the reference page is defined in design/tokens.css.
used_tokens="$(grep -rhoE 'var\(--ms-[A-Za-z0-9_-]+' design/ reference/ | sed 's/^var(//' | LC_ALL=C sort -u)"
defined_tokens="$(grep -hoE '^[[:space:]]*--ms-[A-Za-z0-9_-]+:' design/tokens.css | sed 's/^[[:space:]]*//; s/:$//' | LC_ALL=C sort -u)"
missing_tokens="$(comm -23 <(printf '%s\n' "$used_tokens") <(printf '%s\n' "$defined_tokens"))"
[ -z "$missing_tokens" ] || fail "undefined tokens used:
$missing_tokens"
ok "all --ms-* tokens used are defined in tokens.css"

# 6. Class closure: every ms-* class used in the reference page is defined in
#    design/ CSS (the page's demo-* classes are intentionally out of scope).
used_classes="$(grep -ohE 'class="[^"]*"' reference/index.html | grep -ohE '\bms-[A-Za-z0-9_-]+' | LC_ALL=C sort -u)"
defined_classes="$(grep -hoE '\.ms-[A-Za-z0-9_-]+' design/primitives.css design/tokens.css | sed 's/^\.//' | LC_ALL=C sort -u)"
missing_classes="$(comm -23 <(printf '%s\n' "$used_classes") <(printf '%s\n' "$defined_classes"))"
[ -z "$missing_classes" ] || fail "ms-* classes used in reference/index.html but not defined in design/:
$missing_classes"
ok "all ms-* classes used in the reference page are defined"

# 7. The reference page loads the shipped assets.
grep -q 'design/tokens.css' reference/index.html || fail "reference page does not load tokens.css"
grep -q 'design/primitives.css' reference/index.html || fail "reference page does not load primitives.css"
grep -q 'design/theme.js' reference/index.html || fail "reference page does not load theme.js"
ok "reference page loads the shipped assets"

# 8. License is AGPL-3.0.
head -1 LICENSE | grep -q 'GNU AFFERO GENERAL PUBLIC LICENSE' ||
  fail "LICENSE is not the AGPL text"
ok "LICENSE is AGPL-3.0"

# 9. theme.js syntax (node is preinstalled on CI runners; optional locally).
if command -v node > /dev/null 2>&1; then
  node --check design/theme.js || fail "design/theme.js has a syntax error"
  ok "theme.js syntax"
else
  echo "warn: node not found; skipping theme.js syntax check"
fi

# 10. Regression tests (node:test, zero dependencies; same node availability
#     rule as check 9. CI runs these as a hard gate either way.)
if command -v node > /dev/null 2>&1; then
  node --test tests/*.test.js || fail "regression tests failed"
  ok "regression tests"
else
  echo "warn: node not found; skipping regression tests"
fi

echo "All checks passed."
