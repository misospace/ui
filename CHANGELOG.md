# Changelog

## [0.2.0](https://github.com/misospace/ui/compare/v0.1.0...v0.2.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* **design:** --ms-input changes value in both themes (light hsl(214.3 31.8% 91.4%) to hsl(214.3 31.8% 55%), dark hsl(217.2 32.6% 17.5%) to hsl(217.2 32.6% 45%)), altering rendered input and outline button borders; per the design contract, rendered-output value changes are breaking. Hue and saturation are unchanged.
* **design:** anchor elements carrying .ms-btn or .ms-badge no longer render the browser's default link underline; per the design contract, rendered-output changes are breaking. The reset touches the base .ms-btn and .ms-badge rules only: non-anchor rendering, token values, and every variant rule are unchanged.
* **design:** --ms-destructive in the light theme changes value from hsl(0 84.2% 60.2%) to hsl(0 84.2% 45%), altering rendered output; per the design contract, rendered-output value changes are breaking. Hue and saturation are unchanged; the dark palette is unchanged.

### Features

* **design:** add the application shell with fluid layout and active navigation ([fc69500](https://github.com/misospace/ui/commit/fc6950025a5c615c6c08874329df80be7a1bc507))
* **design:** application shell with fluid layout and active navigation ([ae12c79](https://github.com/misospace/ui/commit/ae12c79ff6619cc6f1212ef75ae6af6ca2154c72))


### Bug Fixes

* **design:** freeze the exported PREFERENCES array ([05ad145](https://github.com/misospace/ui/commit/05ad145a7a6de20fb95874a9ff213bfe4cdccfa1))
* **design:** freeze the exported PREFERENCES array ([9429eef](https://github.com/misospace/ui/commit/9429eef3ce39b81653c836dccac7def855b875da)), refs [#19](https://github.com/misospace/ui/issues/19)
* **design:** meet WCAG AA contrast for light-theme destructive controls ([f629001](https://github.com/misospace/ui/commit/f629001e74f3bab87914e6e73b68798db7cdb3b6))
* **design:** meet WCAG AA contrast for light-theme destructive controls ([0a0103c](https://github.com/misospace/ui/commit/0a0103c1015199b2b7e6456190527aaaca083197))
* **design:** meet WCAG AA non-text contrast for input borders ([23d06bc](https://github.com/misospace/ui/commit/23d06bc1dbd1702e9fbf6f2a1f137f24f3cc815a))
* **design:** meet WCAG AA non-text contrast for input borders ([a3f9c5e](https://github.com/misospace/ui/commit/a3f9c5e8c6504fcd5d2c865a15dfe67d50e4f8f9))
* **design:** preserve focus visibility in forced-colors mode ([bfcc2ba](https://github.com/misospace/ui/commit/bfcc2ba014b4cfd352dcec6b92fd2ca487c9837a))
* **design:** preserve focus visibility in forced-colors mode ([3ce5029](https://github.com/misospace/ui/commit/3ce5029e721e3667abae5bd525ec711ccb91b10c))
* **design:** reset UA link underlines on anchor buttons and badges ([5c6e46f](https://github.com/misospace/ui/commit/5c6e46f2d65a3727ee7ce79dd24c6ccb1c16792f))
* **design:** reset UA link underlines on anchor buttons and badges ([a40bc97](https://github.com/misospace/ui/commit/a40bc97396992e25e12101d69d28d9680ea69d8b))
* **docs:** abort the bundling recipe on digest mismatch ([c27d9f4](https://github.com/misospace/ui/commit/c27d9f4d794ff2b8f5a8d311358b21703b6997ab))
* **docs:** abort the bundling recipe on digest mismatch ([b34c574](https://github.com/misospace/ui/commit/b34c574ee8dd37dd5292bf81cea09fcd920ca99a))
* **reference:** keep the theme switch focus ring distinct when selected ([7981c4f](https://github.com/misospace/ui/commit/7981c4f3079d4e8254e044e2c5bb2edd793ee3bb))
* **reference:** keep the theme switch focus ring distinct when selected ([f36308b](https://github.com/misospace/ui/commit/f36308b28c23f4beaa4a01ca1becb0e17b8f1d52)), refs [#31](https://github.com/misospace/ui/issues/31)
* **reference:** make the wide-table wrapper keyboard-scrollable ([feb5385](https://github.com/misospace/ui/commit/feb5385e9fb8cdee819c1bfb9913f45ea8a4c4db))
* **reference:** make the wide-table wrapper keyboard-scrollable ([b2fc5b2](https://github.com/misospace/ui/commit/b2fc5b29388e9aaa77d9c521a2d386de252b5152)), refs [#30](https://github.com/misospace/ui/issues/30)
* **reference:** mark Light theme option pressed in static markup ([b644edd](https://github.com/misospace/ui/commit/b644edde391abe49963cc8593be055ed0ed6d030))
* **reference:** mark Light theme option pressed in static markup ([cff3f7a](https://github.com/misospace/ui/commit/cff3f7acd81dc4d12cd7fc98dcc1873741796417))
* **reference:** mark the current nav link only from the location hash ([eaf8785](https://github.com/misospace/ui/commit/eaf8785d6c2f7dcaecb95821983a905482f2239a))
* **reference:** name the brand link and omit the dead sign-out controls ([062dab7](https://github.com/misospace/ui/commit/062dab7b16020a6314e5c5abb195bc27db218a11))
* **reference:** sync the current nav link with the location hash ([58be084](https://github.com/misospace/ui/commit/58be084588dbc6c64a1b88f8e1bc621711e821fd))
* **release:** refuse to overwrite published release assets ([516b13d](https://github.com/misospace/ui/commit/516b13dffdcae4cb6467f4680166f06973d5d9a5))
* **release:** refuse to overwrite published release assets ([6b99b66](https://github.com/misospace/ui/commit/6b99b66c05253533f261ceda9758b7a9e43e8a90)), refs [#8](https://github.com/misospace/ui/issues/8)


### Chores

* add missing trailing newline to theme-switch-focus test ([56cbad4](https://github.com/misospace/ui/commit/56cbad4f520c7e274b8597d7114ae3e25c24a447))
* add missing trailing newlines ([d839876](https://github.com/misospace/ui/commit/d83987668143cb0ac55bd742d47002cac378e8ae))
* **ci:** migrate Kanmon to v4 ([786c874](https://github.com/misospace/ui/commit/786c87438950f914bdf29185543eea2a212c20ed))
* **ci:** migrate Kanmon to v4 ([8b1b59a](https://github.com/misospace/ui/commit/8b1b59a546ddab884a18fb2ab4e2ffe5c444eeff))
* **tests:** add the missing trailing newline to forced-colors test ([518ae26](https://github.com/misospace/ui/commit/518ae26edb4e743d2322efa85c700480834ab63f))
* **tests:** add the missing trailing newline to forced-colors test ([2ca2fc9](https://github.com/misospace/ui/commit/2ca2fc9aa6af9df7c0cf5e8011c87f8e38327c1c))


### Documentation

* **reference:** demonstrate anchor buttons and badges ([b1c60bc](https://github.com/misospace/ui/commit/b1c60bc34720419c8663e7a2f3ca6d11e7c02411))


### Refactors

* **test:** one shared helper module for block extraction and color math ([0bd32b9](https://github.com/misospace/ui/commit/0bd32b9653cbf2362393c3fef799d6afa1fd8dd4))
* **test:** one shared helper module for block extraction and color math ([219fc03](https://github.com/misospace/ui/commit/219fc03d1b5342a35a20bba3db7820eba67bf3ac))
* **tests:** reuse block() for the primitives sync check ([0620b12](https://github.com/misospace/ui/commit/0620b12c5237eb8e4486719cbecb2bf8bfaa666a))
* **tests:** reuse block() for the primitives sync check ([1be58de](https://github.com/misospace/ui/commit/1be58de0464b807194a66ea749dfd8488b9a1137))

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
