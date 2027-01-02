# Changelog

## [0.2.0](https://github.com/misospace/ui/compare/v0.1.0...v0.2.0) (2027-01-02)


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
* **reference:** close the mobile nav menu on Escape ([5198258](https://github.com/misospace/ui/commit/51982589147e786259e8db10e6583ff13beb152b))
* **reference:** close the mobile nav menu on Escape ([5b75508](https://github.com/misospace/ui/commit/5b75508f8eb1cabd9ea11f60c13d76d2e0d4671e))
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
* **tests:** match check 7 failure message ([7a9d38a](https://github.com/misospace/ui/commit/7a9d38a6826a24cc83f505d4a07cc2ba7d06ad51))
* **tests:** pass prefix to shared makeRepoCopy helper ([d0e43d1](https://github.com/misospace/ui/commit/d0e43d1dcc73a7520f89fabc374b0e817dcb5d7b))
* **validate:** blank CSS strings before class definition scan ([c1b2942](https://github.com/misospace/ui/commit/c1b29423ef2dc3501e477ad224322f15cc2fe9bc))
* **validate:** build class definitions from comment-stripped CSS ([54135d5](https://github.com/misospace/ui/commit/54135d52746cced80542571f681e54c9a40e57cf))
* **validate:** count classes only in selector position, not preludes ([5d65ea9](https://github.com/misospace/ui/commit/5d65ea9d066bb19971a3e3f63683c305659dfad1))
* **validate:** defer ASI decision past blank and comment-only lines ([0f33461](https://github.com/misospace/ui/commit/0f33461c16f4d33b0c7a199ccbdad489ecaa32bb))
* **validate:** distinguish control/block closers and postfix ++/-- from values in JS regex scan ([8e929e6](https://github.com/misospace/ui/commit/8e929e6ae1e6753c9fcb407e292b44412e91adb5))
* **validate:** do not count disabled stylesheet links as loaded ([ecd71c9](https://github.com/misospace/ui/commit/ecd71c9e2bfa068945b428f78404d134c978fe2f))
* **validate:** do not count quoted or commented definitions ([61f118f](https://github.com/misospace/ui/commit/61f118fb1fd93739f4b5f8ae1766815519014bba))
* **validate:** do not open raw-text mode on end tags ([c465f37](https://github.com/misospace/ui/commit/c465f3765693b7c41918b230d9e3c797527b8870))
* **validate:** end declaration ASI before leading ++/-- ([92ae043](https://github.com/misospace/ui/commit/92ae04309c59c6079435af816f0704ddf75c1097))
* **validate:** expand disabled branch so else-if chain parses ([8241710](https://github.com/misospace/ui/commit/8241710a8a6122e726f4ec75a092bde7aa9d6c49))
* **validate:** fail closed on integrity metadata for required assets ([8c5bdd9](https://github.com/misospace/ui/commit/8c5bdd9beb941f29c9581f3f4799463d3016f7a2))
* **validate:** fail on non-regular design entries instead of blocking ([dcdbaee](https://github.com/misospace/ui/commit/dcdbaee366dc1cc723e613b580ee8bbdc21bac77))
* **validate:** fail on non-regular design entries instead of blocking ([2498a36](https://github.com/misospace/ui/commit/2498a364f762f2087f10b38976f4958e45b4ba0c))
* **validate:** honor JS line comments and template literals in scan ([8eb4a0d](https://github.com/misospace/ui/commit/8eb4a0de59cc1800fda76f686bb350144493fcb9))
* **validate:** keep after-attribute-name state on whitespace ([1c44483](https://github.com/misospace/ui/commit/1c4448319fcfc0bd1baa79a5cdfdfacf965cee6b))
* **validate:** keep declaration state across initializer delimiters and ASI ([f5679d0](https://github.com/misospace/ui/commit/f5679d0cce14885fab583fbb7b102af291e2b957))
* **validate:** keep declaration state across semicolons in nested initializers ([a7774c0](https://github.com/misospace/ui/commit/a7774c033857ccede3c3f6961f13521d5891425b))
* **validate:** keep disabled check in its own branch ([65a21ae](https://github.com/misospace/ui/commit/65a21ae8a982e88fcd40bb8c8eaef8fcb1554a7a))
* **validate:** keep multiline operand keywords and digit identifiers in JS regex scan ([5f0c941](https://github.com/misospace/ui/commit/5f0c9414cd5d288e9b11dccffa405524d5ab108c))
* **validate:** only count class names in selector position ([98e88da](https://github.com/misospace/ui/commit/98e88dab27cc8c9bfcac9cd61324c300e27ba7af))
* **validate:** only quotes after = open quoted values in tags ([b3006c4](https://github.com/misospace/ui/commit/b3006c44f25c5fb43a164d48ac13560b96364b56))
* **validate:** open quoted attribute values only after = in attribute position ([624aef0](https://github.com/misospace/ui/commit/624aef0fa6b728b3c048cf58061dc87017ff0224))
* **validate:** open quoted attribute values only after = in attribute position ([e53aa1c](https://github.com/misospace/ui/commit/e53aa1c7c8669a61e5896790a0602ea06df46d36))
* **validate:** parse attribute names to tokenizer delimiters ([cb4c194](https://github.com/misospace/ui/commit/cb4c194d43ce0a645bde45ae40f68e7cb4ec1480))
* **validate:** preserve regex literals in JS var() scan ([0c2c059](https://github.com/misospace/ui/commit/0c2c0590129a445abb09e6b86a78df2a9cea1cfb))
* **validate:** preserve regex literals in JS var() scan ([32aac3c](https://github.com/misospace/ui/commit/32aac3ccc8c937c2323ddd98edccaadc235cb114))
* **validate:** reach in/of/instanceof check in declaration ASI lookahead ([ccb824a](https://github.com/misospace/ui/commit/ccb824a8b75c40a767cc220a79c1bfd6d1c8dccb))
* **validate:** read declaration stack before popping it ([6b03cd2](https://github.com/misospace/ui/commit/6b03cd29dccda81ca21430a80ba8fe253f3dfdcf))
* **validate:** recognize declarations after control headers and blank regex interiors ([2ba88e7](https://github.com/misospace/ui/commit/2ba88e75f91f6143a7b8ce38cf4b455d8f3b64ab))
* **validate:** recognize regex after debugger/break/continue at line end ([7e3d4fa](https://github.com/misospace/ui/commit/7e3d4fae1f3c3a96f74838ccaac70f012c984701))
* **validate:** recognize regex after for await and class declarations ([029949f](https://github.com/misospace/ui/commit/029949fd508be8f760fcb7a3577d063c354d44bf))
* **validate:** recognize regex after heritage extends only ([c9e41b4](https://github.com/misospace/ui/commit/c9e41b47bdf4f66b5aec9f98875f32358664deac))
* **validate:** recognize regex after labeled break/continue and computed class heritage ([e9d94ea](https://github.com/misospace/ui/commit/e9d94ea34a7aa9a64fe827163f03432765e5d0bd))
* **validate:** recognize regex after labeled function/class declarations ([4addaf7](https://github.com/misospace/ui/commit/4addaf73314249da1342f01c5fd782726e4d780f))
* **validate:** recognize regex after split var/let/const declarations ([f8e96cf](https://github.com/misospace/ui/commit/f8e96cfc1008719435c12578ab52e4d42dcbe8e7))
* **validate:** recognize regex after split var/let/const declarations ([debbcb6](https://github.com/misospace/ui/commit/debbcb66fabee82027c0439585943e94397db741))
* **validate:** recognize regex after throw, default, and spread ([8ed556f](https://github.com/misospace/ui/commit/8ed556f670abc8e718d8b5f01219c4edb5014612))
* **validate:** record declarator state when a block comment flushes a word ([d99e1a7](https://github.com/misospace/ui/commit/d99e1a71971e0198917278b833a90d8a3e64e048))
* **validate:** reset statement position after return/throw/yield at line end ([2ff5274](https://github.com/misospace/ui/commit/2ff5274e3b73a1685e7398c3886aa22d5af42a23))
* **validate:** restore outer declaration state across nested declarations ([e9ed600](https://github.com/misospace/ui/commit/e9ed6003b12f57691b7e29aab309d4e07bf5675c))
* **validate:** treat carriage returns as line breaks in the JS scan ([a063d27](https://github.com/misospace/ui/commit/a063d276aa2235ddace88b67bdfb43f43c5045c4))
* **validate:** treat carriage returns as line breaks in the JS scan ([1f14a88](https://github.com/misospace/ui/commit/1f14a88ba4df3627909b3de85d78f395ffeb75b5))
* **validate:** treat export default function as a declaration in JS scan ([198caa1](https://github.com/misospace/ui/commit/198caa1d132709195f246e0f3434ad3fd16dc848))
* **validate:** treat leading = as part of attribute name ([fdbfda6](https://github.com/misospace/ui/commit/fdbfda647dca9c967a7f83eaeb87f80df7817c17))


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
* **test:** share the validate.sh fixture harness ([1182574](https://github.com/misospace/ui/commit/118257444d5b8dfb17cbeee029a76fa2a0ab937e))
* **test:** share the validate.sh fixture harness ([7bdb1b4](https://github.com/misospace/ui/commit/7bdb1b4fe6bcb6f333e60a1d5a20e8bda309ab97))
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
