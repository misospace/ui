# Changelog

## [0.2.0](https://github.com/misospace/ui/compare/v0.1.0...v0.2.0) (2026-12-11)


### ⚠ BREAKING CHANGES

* **design:** --ms-destructive in the light theme changes value from hsl(0 84.2% 60.2%) to hsl(0 84.2% 45%), altering rendered output; per the design contract, rendered-output value changes are breaking. Hue and saturation are unchanged; the dark palette is unchanged.

### Bug Fixes

* **design:** meet WCAG AA contrast for light-theme destructive controls ([f629001](https://github.com/misospace/ui/commit/f629001e74f3bab87914e6e73b68798db7cdb3b6))
* **design:** meet WCAG AA contrast for light-theme destructive controls ([0a0103c](https://github.com/misospace/ui/commit/0a0103c1015199b2b7e6456190527aaaca083197))
* **design:** preserve focus visibility in forced-colors mode ([bfcc2ba](https://github.com/misospace/ui/commit/bfcc2ba014b4cfd352dcec6b92fd2ca487c9837a))
* **design:** preserve focus visibility in forced-colors mode ([3ce5029](https://github.com/misospace/ui/commit/3ce5029e721e3667abae5bd525ec711ccb91b10c))
* **docs:** abort the bundling recipe on digest mismatch ([c27d9f4](https://github.com/misospace/ui/commit/c27d9f4d794ff2b8f5a8d311358b21703b6997ab))
* **docs:** abort the bundling recipe on digest mismatch ([b34c574](https://github.com/misospace/ui/commit/b34c574ee8dd37dd5292bf81cea09fcd920ca99a))
* **release:** refuse to overwrite published release assets ([516b13d](https://github.com/misospace/ui/commit/516b13dffdcae4cb6467f4680166f06973d5d9a5))
* **release:** refuse to overwrite published release assets ([6b99b66](https://github.com/misospace/ui/commit/6b99b66c05253533f261ceda9758b7a9e43e8a90)), closes [#8](https://github.com/misospace/ui/issues/8)

## 0.1.0 (2026-12-10)


### ⚠ BREAKING CHANGES

* **tokens:** status and priority token values change rendered badge colors in the light theme (and backlog/blocked in dark).

### Features

* bootstrap misospace/ui design foundation ([c296146](https://github.com/misospace/ui/commit/c2961467c3f473a815bf9f0cf00405c852ec4361))


### Bug Fixes

* **ci:** pass test files, not a directory ([974fa61](https://github.com/misospace/ui/commit/974fa61bb514e244782ac893eb9cc16003734120))
* **release:** start the version series at 0.1.0 ([e396527](https://github.com/misospace/ui/commit/e3965273fdc21d319d6b3f7db1549ed9355fc53d))
* **theme:** support explicit system preference ([3660b52](https://github.com/misospace/ui/commit/3660b522dd9be7aceb2b3bbba8f802450bb647cd))
* **tokens:** meet WCAG AA on status badges ([5d4b3d1](https://github.com/misospace/ui/commit/5d4b3d183a90c80706e2cd24b095c97d3c94f3d5))


### Chores

* add missing trailing newlines ([b358e57](https://github.com/misospace/ui/commit/b358e57a3408df8ef1290612dcf8a99c8b2667c6))
* **labels:** align type labels with dispatch ([bb17e09](https://github.com/misospace/ui/commit/bb17e090b1dae7e8af0c9d0ccab05b7cb7f0258f))


### Documentation

* **agents:** record the WCAG token exception ([5eeb87a](https://github.com/misospace/ui/commit/5eeb87a7feb1fc4fef89f12daa4e1423301511f5))
* record the WCAG token exception and add trailing newlines ([598add8](https://github.com/misospace/ui/commit/598add8b92677fc38a74e4b0e2ecca43d5534b78))
* require consumer-pinned sha256 digests ([c05097e](https://github.com/misospace/ui/commit/c05097ed6ceb3937cf69f0e35b4ce6e10cb9c501))
