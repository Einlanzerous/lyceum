# Changelog

## [1.18.1](https://github.com/Einlanzerous/lyceum/compare/v1.18.0...v1.18.1) (2026-12-31)


### Bug Fixes

* **android:** say when devices, household and review cannot load (LYCM-175) ([#140](https://github.com/Einlanzerous/lyceum/issues/140)) ([ce7d5f6](https://github.com/Einlanzerous/lyceum/commit/ce7d5f647f1e5489ffae0e6d4ecc279cf3b3f641))
* **sync:** answer 404 when the synced book is gone (LYCM-182) ([#138](https://github.com/Einlanzerous/lyceum/issues/138)) ([903cd15](https://github.com/Einlanzerous/lyceum/commit/903cd152d79a43844918d40b03676bd433045dd1))
* **web:** serve the app's assets compressed and cacheable (LYCM-173) ([#141](https://github.com/Einlanzerous/lyceum/issues/141)) ([e96e087](https://github.com/Einlanzerous/lyceum/commit/e96e08745cd0d1d00f0d45231aeb30f6bc891a0f))

## [1.18.0](https://github.com/Einlanzerous/lyceum/compare/v1.17.0...v1.18.0) (2026-12-28)


### Features

* **mobile:** cached shelf, session and offline queue on Android (LYCM-177) ([#131](https://github.com/Einlanzerous/lyceum/issues/131)) ([417625f](https://github.com/Einlanzerous/lyceum/commit/417625f5c3dbe31bdc486a8d6062ad3f324b46ac))
* **mobile:** open and keep reading a downloaded book with no signal (LYCM-178) ([#133](https://github.com/Einlanzerous/lyceum/issues/133)) ([bc8793e](https://github.com/Einlanzerous/lyceum/commit/bc8793e580fae9e3a24da5ad5c3a715162ea9103))
* **mobile:** show downloaded books, and download or remove one by long press (LYCM-184) ([#134](https://github.com/Einlanzerous/lyceum/issues/134)) ([75c4d66](https://github.com/Einlanzerous/lyceum/commit/75c4d660caa2e3d6a6b3db440c4aa981dd9e0b32))

## [1.17.0](https://github.com/Einlanzerous/lyceum/compare/v1.16.0...v1.17.0) (2026-12-19)


### Features

* **wails:** sign in to the desktop shell from an invite link (LYCM-168) ([#128](https://github.com/Einlanzerous/lyceum/issues/128)) ([7d39055](https://github.com/Einlanzerous/lyceum/commit/7d39055cda90010aa5dc8b7a8460a233994098fb))


### Bug Fixes

* **mobile:** say the server can't be reached instead of spinning (LYCM-172) ([#130](https://github.com/Einlanzerous/lyceum/issues/130)) ([1ac290c](https://github.com/Einlanzerous/lyceum/commit/1ac290c08f2a470c3bbe1993dbaa316ab5ff1f0c))
* **wails:** let the desktop shell's API calls through CORS (LYCM-168) ([#127](https://github.com/Einlanzerous/lyceum/issues/127)) ([ce64029](https://github.com/Einlanzerous/lyceum/commit/ce64029157be77aebfa4abe6a19ca105defef86a))

## [1.16.0](https://github.com/Einlanzerous/lyceum/compare/v1.15.0...v1.16.0) (2026-12-07)


### Features

* **app:** All / Reading / Unread chips on the unfolded list pane (LYCM-147) ([#118](https://github.com/Einlanzerous/lyceum/issues/118)) ([86b6a94](https://github.com/Einlanzerous/lyceum/commit/86b6a949fa7d32d306d02829e96d84f325727707))
* **app:** nav rail on the library at 600dp and wider (LYCM-145) ([#115](https://github.com/Einlanzerous/lyceum/issues/115)) ([3fcc726](https://github.com/Einlanzerous/lyceum/commit/3fcc726543a8180ee35d5c0d80f5610f875e07e7))
* **app:** unfolded library is a list pane plus a detail pane (LYCM-146) ([#117](https://github.com/Einlanzerous/lyceum/issues/117)) ([e94c297](https://github.com/Einlanzerous/lyceum/commit/e94c297e403380ad87c80007c718cf22028982cf))
* **cli:** reconcile-wanted joins wanted rows to shelved books (LYCM-160) ([#112](https://github.com/Einlanzerous/lyceum/issues/112)) ([411f8f6](https://github.com/Einlanzerous/lyceum/commit/411f8f67f9cc5395b976a36a0cb8226051afb6b5))
* **ingest:** hold watched-folder EPUBs that contradict their folders (LYCM-161) ([#113](https://github.com/Einlanzerous/lyceum/issues/113)) ([d795fa1](https://github.com/Einlanzerous/lyceum/commit/d795fa109c4d6b15b3799338d14591580959ad78))
* **library:** book description and publication year from EPUB to the detail pane (LYCM-148) ([#119](https://github.com/Einlanzerous/lyceum/issues/119)) ([86971a4](https://github.com/Einlanzerous/lyceum/commit/86971a489a5940d229863d5cfbe6ce1e692f94bb))
* **reader:** Auto / Spread / Single layout setting in the Aa popover (LYCM-153) ([#120](https://github.com/Einlanzerous/lyceum/issues/120)) ([68a7ba9](https://github.com/Einlanzerous/lyceum/commit/68a7ba9ca5e6bc428ac51e30f8af6170cfc6a556))
* **reader:** two-page spread with the crease as the gutter (LYCM-152) ([#116](https://github.com/Einlanzerous/lyceum/issues/116)) ([206e4cb](https://github.com/Einlanzerous/lyceum/commit/206e4cb293a1fcda5f0fa88ced5521e266056834))
* **reader:** wide single column on the unfolded Fold (LYCM-151) ([#114](https://github.com/Einlanzerous/lyceum/issues/114)) ([802a38c](https://github.com/Einlanzerous/lyceum/commit/802a38c21c8dc2fbb9bdaf45408f5fbe81226e2b))


### Bug Fixes

* **reader:** fold, unfold and layout switches keep the reading position (LYCM-154) ([#121](https://github.com/Einlanzerous/lyceum/issues/121)) ([57d2414](https://github.com/Einlanzerous/lyceum/commit/57d2414306f9ca1f78cd9af686d23522b86bf93e))
* **reader:** inset the Android WebView reader below the system bars (LYCM-154) ([#122](https://github.com/Einlanzerous/lyceum/issues/122)) ([e183d91](https://github.com/Einlanzerous/lyceum/commit/e183d91e6676c26adfd433f32babfcc4eafb4cd9))
* **reader:** verify the rendered layout after a switch and re-lay-out until it matches (LYCM-154) ([#123](https://github.com/Einlanzerous/lyceum/issues/123)) ([4c9dea8](https://github.com/Einlanzerous/lyceum/commit/4c9dea809fd9203c1f7bf2c542b7dedb0bc20bf5))

## [1.15.0](https://github.com/Einlanzerous/lyceum/compare/v1.14.1...v1.15.0) (2026-12-03)


### Features

* **brand:** replace the diamond icon with the bookshelf mark (LYCM-143) ([#110](https://github.com/Einlanzerous/lyceum/issues/110)) ([bf4abda](https://github.com/Einlanzerous/lyceum/commit/bf4abda072d30f93e65ad7e379afd9b58433dfdb))

## [1.14.1](https://github.com/Einlanzerous/lyceum/compare/v1.14.0...v1.14.1) (2026-11-23)


### Bug Fixes

* **web:** native dialogs, focus rings, menu keyboard nav, Firefox 160 floor (LYCM-142) ([#108](https://github.com/Einlanzerous/lyceum/issues/108)) ([0b9fc31](https://github.com/Einlanzerous/lyceum/commit/0b9fc3169c3ebaa864666263a139ad6fbfeecfef))

## [1.14.0](https://github.com/Einlanzerous/lyceum/compare/v1.13.2...v1.14.0) (2026-11-22)


### Features

* **auth:** database service tokens, audit log and active-users count (LYCM-140) ([#106](https://github.com/Einlanzerous/lyceum/issues/106)) ([6def367](https://github.com/Einlanzerous/lyceum/commit/6def3672f2f0e971909d3855da39b17e56f5b910))

## [1.13.2](https://github.com/Einlanzerous/lyceum/compare/v1.13.1...v1.13.2) (2026-10-25)


### Bug Fixes

* **web:** bump @xmldom/xmldom and toolchain past known advisories (LYCM-138) ([#103](https://github.com/Einlanzerous/lyceum/issues/103)) ([d833fa0](https://github.com/Einlanzerous/lyceum/commit/d833fa0dd91a9c68dd8cf3c203abfa1d4dcb96a5))

## [1.13.1](https://github.com/Einlanzerous/lyceum/compare/v1.13.0...v1.13.1) (2026-10-16)


### Bug Fixes

* **deploy:** build on go 1.26 and alpine 3.23, both EOL as they were (SERV-170) ([#100](https://github.com/Einlanzerous/lyceum/issues/100)) ([5d93063](https://github.com/Einlanzerous/lyceum/commit/5d93063b4386dd9df0894e2fc6f2352efacb6c8b))
* **ingest:** suggest existing series names on the verify series inputs (LYCM-97) ([#102](https://github.com/Einlanzerous/lyceum/issues/102)) ([1f90a3b](https://github.com/Einlanzerous/lyceum/commit/1f90a3b82990a1689bbbbefe1b86d64c7e320676))

## [1.13.0](https://github.com/Einlanzerous/lyceum/compare/v1.12.0...v1.13.0) (2026-08-28)


### Features

* **acquire:** give a newly added Bindery author the E-Book quality profile (LYCM-81) ([#96](https://github.com/Einlanzerous/lyceum/issues/96)) ([5ad8a2a](https://github.com/Einlanzerous/lyceum/commit/5ad8a2a26478968d1b0ee9f392485d5dbf45c045))
* **books:** make series editable after ingest (LYCM-129) ([#94](https://github.com/Einlanzerous/lyceum/issues/94)) ([acb7e20](https://github.com/Einlanzerous/lyceum/commit/acb7e20f7b21686083e675a6b54b23311bcf06df))
* **ingest:** confirm a no_match candidate with typed title/author (LYCM-124) ([#95](https://github.com/Einlanzerous/lyceum/issues/95)) ([361c546](https://github.com/Einlanzerous/lyceum/commit/361c54659ecd39931f0635405b0fae955d163dcf))
* **inventory:** join a grabbed EPUB to its wanted entry by title/author, or by hand (LYCM-128) ([#97](https://github.com/Einlanzerous/lyceum/issues/97)) ([71c95b2](https://github.com/Einlanzerous/lyceum/commit/71c95b2dd75583e31a0a86efa577164e64373da5))


### Bug Fixes

* **acquire:** retry a Bindery add that 404s while the author's catalogue syncs (LYCM-127) ([#93](https://github.com/Einlanzerous/lyceum/issues/93)) ([257e588](https://github.com/Einlanzerous/lyceum/commit/257e588c1ab837b4b707e90bac120c67a510172f))
* **auth:** contain a malformed Access signing key instead of dying on it (LYCM-122) ([#88](https://github.com/Einlanzerous/lyceum/issues/88)) ([6457ac0](https://github.com/Einlanzerous/lyceum/commit/6457ac07e27638e801d0e752b8f95e0b0e41db4a))
* **ci:** pin the wrappers job to Go 1.26 instead of stable (LYCM-131) ([#98](https://github.com/Einlanzerous/lyceum/issues/98)) ([4c70acf](https://github.com/Einlanzerous/lyceum/commit/4c70acf7cc22ea535bcb14fb4ef6e3104413264a))
* **ci:** publish :latest from the release build only (LYCM-121) ([#89](https://github.com/Einlanzerous/lyceum/issues/89)) ([d4292b2](https://github.com/Einlanzerous/lyceum/commit/d4292b2b7d6262c5c39740cf7b33bf577d7c7430))
* **ingest:** re-resolve a skipped or no_match ISBN in place instead of filing it duplicate (LYCM-125) ([#92](https://github.com/Einlanzerous/lyceum/issues/92)) ([d5bf705](https://github.com/Einlanzerous/lyceum/commit/d5bf7054d7b8a727691e39c9db027c60b2966fea))
* **library:** label series volumes by series_index, not list position (LYCM-130) ([#91](https://github.com/Einlanzerous/lyceum/issues/91)) ([e68552b](https://github.com/Einlanzerous/lyceum/commit/e68552b75d0492eeac7b4aec50748ab20203b630))

## [1.12.0](https://github.com/Einlanzerous/lyceum/compare/v1.11.0...v1.12.0) (2026-08-23)


### Features

* **health:** report version and sha on /healthz (LYCM-121) ([#86](https://github.com/Einlanzerous/lyceum/issues/86)) ([13ebe1f](https://github.com/Einlanzerous/lyceum/commit/13ebe1fdb98dc72ffb8c04c7ad91cb40ba1a6c4c))

## [1.11.0](https://github.com/Einlanzerous/lyceum/compare/v1.10.0...v1.11.0) (2026-08-23)


### Features

* **auth:** refuse to boot a household into single-user mode (LYCM-116) ([#81](https://github.com/Einlanzerous/lyceum/issues/81)) ([8e7a91e](https://github.com/Einlanzerous/lyceum/commit/8e7a91ea3b442c59f4747d41c99ab264089b2f1b))
* **mobile:** scan an invite to find the library and get in (LYCM-103) ([#82](https://github.com/Einlanzerous/lyceum/issues/82)) ([f942706](https://github.com/Einlanzerous/lyceum/commit/f9427060e2f20b48b4a138c86aeaa95cfe02c879))


### Bug Fixes

* **cli:** keep the database password out of `lyceum --help` (LYCM-119) ([#80](https://github.com/Einlanzerous/lyceum/issues/80)) ([43503fe](https://github.com/Einlanzerous/lyceum/commit/43503fe217cb9a1fa89897caa5b8a1ff959f6ce3))


### Maintenance

* **mobile:** keep the store build free of anybody's server (LYCM-104) ([#85](https://github.com/Einlanzerous/lyceum/issues/85)) ([51edf90](https://github.com/Einlanzerous/lyceum/commit/51edf90fbbba9b5c0d548cfa659bd9dade3dc93d))

## [1.10.0](https://github.com/Einlanzerous/lyceum/compare/v1.9.0...v1.10.0) (2026-08-05)


### Features

* **auth:** invites carry the origin a phone can reach (LYCM-102) ([#79](https://github.com/Einlanzerous/lyceum/issues/79)) ([4776f17](https://github.com/Einlanzerous/lyceum/commit/4776f176d1a96b51c04e494891ceb99e573d2917))


### Bug Fixes

* **web:** make lint warnings fixable again (LYCM-117) ([#77](https://github.com/Einlanzerous/lyceum/issues/77)) ([7e556b3](https://github.com/Einlanzerous/lyceum/commit/7e556b394944e36316837e5f57c38c01ce0fc9d5))

## [1.9.0](https://github.com/Einlanzerous/lyceum/compare/v1.8.0...v1.9.0) (2026-08-03)


### Features

* **mobile:** ingest QC review queue on Android (LYCM-72) ([#74](https://github.com/Einlanzerous/lyceum/issues/74)) ([78e8d57](https://github.com/Einlanzerous/lyceum/commit/78e8d579a5363514dfa857045e9824e0d8f56a70))

## [1.8.0](https://github.com/Einlanzerous/lyceum/compare/v1.7.4...v1.8.0) (2026-08-03)


### Features

* **ingest:** hold a second copy of a book for review (LYCM-113) ([#73](https://github.com/Einlanzerous/lyceum/issues/73)) ([c0dd211](https://github.com/Einlanzerous/lyceum/commit/c0dd211dc700219ac333f8de1eaf010129700d9c))


### Performance Improvements

* **library:** batch each reader's positions and read marks (LYCM-115) ([#72](https://github.com/Einlanzerous/lyceum/issues/72)) ([cca820a](https://github.com/Einlanzerous/lyceum/commit/cca820ab88de5333061a4d0547e31e9e33755432))


### Maintenance

* **db:** drop the vestigial books.finished_at column (LYCM-114) ([#70](https://github.com/Einlanzerous/lyceum/issues/70)) ([3a95a7e](https://github.com/Einlanzerous/lyceum/commit/3a95a7ef51b9f4968b8a590ff1fa5f215a88c444))

## [1.7.4](https://github.com/Einlanzerous/lyceum/compare/v1.7.3...v1.7.4) (2026-08-02)


### Bug Fixes

* **library:** keep a series pinned after finishing a volume (LYCM-108) ([#68](https://github.com/Einlanzerous/lyceum/issues/68)) ([1398330](https://github.com/Einlanzerous/lyceum/commit/1398330b585f8f52698e7edb39b46310419772d2))
* **library:** mark-as-read becomes yours, not the household's (LYCM-112) ([#69](https://github.com/Einlanzerous/lyceum/issues/69)) ([8e7ff7a](https://github.com/Einlanzerous/lyceum/commit/8e7ff7aa02b5064e5346d27084931abb64281de8))
* **library:** match watched paths across Unicode forms, and let you delete books (LYCM-109) ([#66](https://github.com/Einlanzerous/lyceum/issues/66)) ([e981121](https://github.com/Einlanzerous/lyceum/commit/e9811217b6389a9a7682844d1341e17e68774c3b))

## [1.7.3](https://github.com/Einlanzerous/lyceum/compare/v1.7.2...v1.7.3) (2026-07-31)


### Bug Fixes

* **auth:** let a signed-in person issue themselves a device key (LYCM-105) ([#62](https://github.com/Einlanzerous/lyceum/issues/62)) ([56a0f61](https://github.com/Einlanzerous/lyceum/commit/56a0f615c83b8c328c3650cd410d1d1da69278c0))
* **reader:** normalize book typography so the reading controls work (LYCM-110) ([#65](https://github.com/Einlanzerous/lyceum/issues/65)) ([6a4fe4b](https://github.com/Einlanzerous/lyceum/commit/6a4fe4b7f33b8e1639fe21db5f47cf738e87ec93))

## [1.7.2](https://github.com/Einlanzerous/lyceum/compare/v1.7.1...v1.7.2) (2026-07-22)


### Bug Fixes

* **acquire:** raise Bindery Want timeout and retry transient failures (LYCM-99) ([#60](https://github.com/Einlanzerous/lyceum/issues/60)) ([62fa3c1](https://github.com/Einlanzerous/lyceum/commit/62fa3c1961c7bd2045fb3507dea615aadce65b9b))

## [1.7.1](https://github.com/Einlanzerous/lyceum/compare/v1.7.0...v1.7.1) (2026-07-21)


### Bug Fixes

* **ingest:** per-book series drafts, no carry-over, and confirm/batch-done feedback (LYCM-95) ([#58](https://github.com/Einlanzerous/lyceum/issues/58)) ([dc62e25](https://github.com/Einlanzerous/lyceum/commit/dc62e2554de3f624bc85957256b39800be01a2f0))
* **library:** bound concurrent cover fetches so the shelf doesn't flood on load (LYCM-96) ([#57](https://github.com/Einlanzerous/lyceum/issues/57)) ([f07a8da](https://github.com/Einlanzerous/lyceum/commit/f07a8da449940a384e1f1755ca3b51d2a89a6a09))

## [1.7.0](https://github.com/Einlanzerous/lyceum/compare/v1.6.0...v1.7.0) (2026-07-20)


### Features

* **auth:** Cloudflare Access SSO sign-in (LYCM-85) ([#56](https://github.com/Einlanzerous/lyceum/issues/56)) ([5bef1ec](https://github.com/Einlanzerous/lyceum/commit/5bef1ec5d2ed94b312d4727f00fe53d2f2fa4b2c))


### Bug Fixes

* **mobile-release:** upload AAB to Play closed-testing (alpha) track (LYCM-94) ([#54](https://github.com/Einlanzerous/lyceum/issues/54)) ([fa7cf9b](https://github.com/Einlanzerous/lyceum/commit/fa7cf9b0bce74d3c75ae18f2484571c941f07c8a))

## [1.6.0](https://github.com/Einlanzerous/lyceum/compare/v1.5.0...v1.6.0) (2026-07-18)


### Features

* **auth:** QR cross-device sign-in — scan/display invite instead of pasting (LYCM-88) ([#50](https://github.com/Einlanzerous/lyceum/issues/50)) ([e3ebacb](https://github.com/Einlanzerous/lyceum/commit/e3ebacb514ca1f960790e46eceaf1558e0bab674))
* **auth:** typeable pairing code for cross-device sign-in (LYCM-88 PR2) ([#53](https://github.com/Einlanzerous/lyceum/issues/53)) ([64e7f34](https://github.com/Einlanzerous/lyceum/commit/64e7f341b48b55d81a764b5c7d170a110ebd8ccc))

## [1.5.0](https://github.com/Einlanzerous/lyceum/compare/v1.4.0...v1.5.0) (2026-07-16)


### Features

* **ingest:** scan/verify UX polish — top toast, add-book modal, sticky series, re-resolve, Bookland guard (LYCM-75) ([#48](https://github.com/Einlanzerous/lyceum/issues/48)) ([55eefe3](https://github.com/Einlanzerous/lyceum/commit/55eefe3a526334b3b7406e74c831231d21faeec7))


### Bug Fixes

* **reader:** correct progress on open when resuming mid-book (LYCM-87) ([#47](https://github.com/Einlanzerous/lyceum/issues/47)) ([daf9b0e](https://github.com/Einlanzerous/lyceum/commit/daf9b0e8e703e8369121957cae3a8b5f145231dc))

## [1.4.0](https://github.com/Einlanzerous/lyceum/compare/v1.3.3...v1.4.0) (2026-07-14)


### Features

* **auth:** household accounts — users, sessions, per-user reading positions (LYCM-801) ([#43](https://github.com/Einlanzerous/lyceum/issues/43)) ([37b6a9d](https://github.com/Einlanzerous/lyceum/commit/37b6a9da8c2b73394305cd8a600966297251a717))
* **mobile:** Flutter parity for household accounts (LYCM-86) ([cbb30cf](https://github.com/Einlanzerous/lyceum/commit/cbb30cf7f10cfb7835cecaa57b8f4ee8539dd94d))

## [1.3.3](https://github.com/Einlanzerous/lyceum/compare/v1.3.2...v1.3.3) (2026-07-13)


### Bug Fixes

* **ingest:** carry confirm-time series intent through inventory to the ingested book (LYCM-82) ([#41](https://github.com/Einlanzerous/lyceum/issues/41)) ([e783070](https://github.com/Einlanzerous/lyceum/commit/e7830707fabdb9b70e29f7c0bf75d9cf6805ed7f))

## [1.3.2](https://github.com/Einlanzerous/lyceum/compare/v1.3.1...v1.3.2) (2026-07-12)


### Bug Fixes

* **ingest:** dispatch acquirer.Want in the background so confirm returns immediately (LYCM-79) ([#39](https://github.com/Einlanzerous/lyceum/issues/39)) ([9908a91](https://github.com/Einlanzerous/lyceum/commit/9908a912791bbd3c83c8114079dee47b7c440aab))
* **ingest:** match source_path case-insensitively so re-cased files update in place (LYCM-68) ([#37](https://github.com/Einlanzerous/lyceum/issues/37)) ([021b705](https://github.com/Einlanzerous/lyceum/commit/021b7059f48e13b561f3843afa2f2025f3f3f7a6))
* **watch:** surface non-EPUB book landings instead of silently skipping them (LYCM-77) ([#38](https://github.com/Einlanzerous/lyceum/issues/38)) ([d6fa658](https://github.com/Einlanzerous/lyceum/commit/d6fa658cb4f30ab45e3f3057b23934aa29160ec1))
* **web:** equal grid tracks — minmax(0,1fr) so a long title can't widen a column (LYCM-80) ([#36](https://github.com/Einlanzerous/lyceum/issues/36)) ([1204725](https://github.com/Einlanzerous/lyceum/commit/1204725b5724255324738af92827ff61953959d7))

## [1.3.1](https://github.com/Einlanzerous/lyceum/compare/v1.3.0...v1.3.1) (2026-07-12)


### Bug Fixes

* **ingest:** auto-close a batch when its last candidate is resolved ([#35](https://github.com/Einlanzerous/lyceum/issues/35)) ([8b7a433](https://github.com/Einlanzerous/lyceum/commit/8b7a4337946c5e5c17e4bbb5d7c918142dbf2a3b))
* **mobile:** 16 KB page-align native libs — bump mobile_scanner to 7.2.0 (LYCM-73) ([#33](https://github.com/Einlanzerous/lyceum/issues/33)) ([cd62c46](https://github.com/Einlanzerous/lyceum/commit/cd62c4678e40df16e92c068d3d27ad8635509bec))

## [1.3.0](https://github.com/Einlanzerous/lyceum/compare/v1.2.1...v1.3.0) (2026-07-12)


### Features

* **acquire:** live Bindery acquirer (grab w/ bookId via searchOnAdd) (LYCM-35) ([#28](https://github.com/Einlanzerous/lyceum/issues/28)) ([598b18d](https://github.com/Einlanzerous/lyceum/commit/598b18dbc6d8e5de6110267f5aeece7b6c498a85))
* **ingest:** ISBN batch review + verify admin (LYCM-603) ([#26](https://github.com/Einlanzerous/lyceum/issues/26)) ([cbc01bf](https://github.com/Einlanzerous/lyceum/commit/cbc01bf8957603271100c136d0cbe432d4d7e6bc))
* **ingest:** normalize cover art at ingest (LYCM-65) ([#30](https://github.com/Einlanzerous/lyceum/issues/30)) ([d386d05](https://github.com/Einlanzerous/lyceum/commit/d386d05ba1db8c0b061d01731f1518513eb6597c))
* **ingest:** QC review/override queue for new ingests (LYCM-58) ([#31](https://github.com/Einlanzerous/lyceum/issues/31)) ([2dc64c9](https://github.com/Einlanzerous/lyceum/commit/2dc64c9494b6530852594f708481a5de36283082))
* **inventory:** reconcile print↔ebook ISBNs by work (LYCM-35) ([#29](https://github.com/Einlanzerous/lyceum/issues/29)) ([b5463b8](https://github.com/Einlanzerous/lyceum/commit/b5463b8d12879f3f936456bc6bf253bc2b8d0c5e))
* **mobile:** in-app ISBN barcode scanning (LYCM-602/LYCM-34) ([#32](https://github.com/Einlanzerous/lyceum/issues/32)) ([0b56bca](https://github.com/Einlanzerous/lyceum/commit/0b56bcaa45a27f3a8283dd4a3974d412e4c3a87f))

## [1.2.1](https://github.com/Einlanzerous/lyceum/compare/v1.2.0...v1.2.1) (2026-07-10)


### Bug Fixes

* **sync:** resume from the furthest position across devices, not the latest write ([#24](https://github.com/Einlanzerous/lyceum/issues/24)) ([c4438d4](https://github.com/Einlanzerous/lyceum/commit/c4438d4e051dcb0f70dd40371d7e27f49ea6076f))

## [1.2.0](https://github.com/Einlanzerous/lyceum/compare/v1.1.0...v1.2.0) (2026-07-09)


### Features

* **api:** LYCM-66 book delete API + stable-identity folder ingest ([#17](https://github.com/Einlanzerous/lyceum/issues/17)) ([c83ae4e](https://github.com/Einlanzerous/lyceum/commit/c83ae4e23a6429bdd72c18a586c6f32fd1fd0258))
* **deploy:** LYCM-61 production image + GHCR publish ([#15](https://github.com/Einlanzerous/lyceum/issues/15)) ([7283cbd](https://github.com/Einlanzerous/lyceum/commit/7283cbdc90eb60db664641844a1d816bd4fab628))
* library sort, search, and series roll-up (LYCM-62/63/36) ([#19](https://github.com/Einlanzerous/lyceum/issues/19)) ([584818a](https://github.com/Einlanzerous/lyceum/commit/584818a588d1f693b5b8ca47589b5d4f46865c4b))
* **library:** mark books as read (manual finished flag) ([#23](https://github.com/Einlanzerous/lyceum/issues/23)) ([191f061](https://github.com/Einlanzerous/lyceum/commit/191f061987fbd634a7e942b1b9eb1ae347c78d80))
* **library:** polish series UI + restyle sort dropdown ([#20](https://github.com/Einlanzerous/lyceum/issues/20)) ([99dcf19](https://github.com/Einlanzerous/lyceum/commit/99dcf19bbc81137a179d45e7fed165924df5a06c))
* **library:** series card wears the cover of the volume you're on ([#22](https://github.com/Einlanzerous/lyceum/issues/22)) ([a982553](https://github.com/Einlanzerous/lyceum/commit/a9825533446431fd99ac159ab7994dc593026b1f))
* **mobile:** LYCM-60 richer library covers (larger 2-up grid tiles) ([#14](https://github.com/Einlanzerous/lyceum/issues/14)) ([6bd6275](https://github.com/Einlanzerous/lyceum/commit/6bd6275aefca103e98f34648b03aa60f89b20d60))


### Bug Fixes

* **ci:** LYCM-59 build Windows installer (makensis was missing on runner) ([#12](https://github.com/Einlanzerous/lyceum/issues/12)) ([c7edbfc](https://github.com/Einlanzerous/lyceum/commit/c7edbfc2e174c5e29da54014974d6a8724a016f2))
* **mobile:** LYCM-54 stop Android hang on unreachable backend + kill ephemeral dev port ([#16](https://github.com/Einlanzerous/lyceum/issues/16)) ([b1cc8af](https://github.com/Einlanzerous/lyceum/commit/b1cc8af8f1cf0e85b5bd8c44cefadcff89c8b7e7))

## [1.1.0](https://github.com/Einlanzerous/lyceum/compare/v1.0.0...v1.1.0) (2026-07-07)


### Features

* **mobile:** LYCM-700 app icon, privacy policy, robust versionCode ([#10](https://github.com/Einlanzerous/lyceum/issues/10)) ([d1ee57e](https://github.com/Einlanzerous/lyceum/commit/d1ee57e61290ba31da0da0d427437279031f6c51))

## 1.0.0 (2026-07-07)


### Features

* **backend:** LYCM-400 — ecosystem & agent integration (Phase 4) ([0899950](https://github.com/Einlanzerous/lyceum/commit/089995064e4e68383bd41a8cc1820f87edd7a176))
* **backend:** LYCM-601 — ISBN inventory + folder-ingest acquisition pipeline ([931b7d2](https://github.com/Einlanzerous/lyceum/commit/931b7d236998e8d8958bae19a3c322d0f2d035a3))
* **covers:** LYCM-56 fetch canonical cover art (Apple Books) + backfill tool ([0fa8d22](https://github.com/Einlanzerous/lyceum/commit/0fa8d226d82b7248f1c177d4d21a24019747bd11))
* **mobile:** LYCM-700 native Flutter Android app + shared reader/UX refinements ([e4eba11](https://github.com/Einlanzerous/lyceum/commit/e4eba11680101204337547a27ee0dbde05e5dda0))
* **mobile:** LYCM-700 signed Android release pipeline ([#9](https://github.com/Einlanzerous/lyceum/issues/9)) ([5128a47](https://github.com/Einlanzerous/lyceum/commit/5128a4750da72b7fd0a9c8b6385fe07a993d380c))
* **wails:** Lyceum brand-mark app icon ([1a82425](https://github.com/Einlanzerous/lyceum/commit/1a82425129c0c302f2eebe24b22c346a22af61d7))
* **web:** add favicon from the Lyceum brand mark ([6f3c21c](https://github.com/Einlanzerous/lyceum/commit/6f3c21c55b6284e9b2b737c8ed4fafe95b057dbd))
* **web:** default-server seam for a zero-config native build ([7d7aa1d](https://github.com/Einlanzerous/lyceum/commit/7d7aa1d048f0f16f9b7925d6409a0ee0e08c63c6))
* **web:** implement the Lyceum design system (dark/light, brass-on-charcoal) ([bf073b7](https://github.com/Einlanzerous/lyceum/commit/bf073b7386555984adfa199fb3eebc8d1962f799))
* **web:** in-app update check for the native shell ([430a90d](https://github.com/Einlanzerous/lyceum/commit/430a90d711c6334be232bcddc8edb117e495d5f7))
* **web:** in-reader quick-settings panel + clearer Contents icon ([377f9b1](https://github.com/Einlanzerous/lyceum/commit/377f9b1b9bc37825227765240b23ac8d9c4267bf))
* **web:** LYCM-501 — library theme toggle + Settings page scaffold ([ec65f43](https://github.com/Einlanzerous/lyceum/commit/ec65f4388efd696ee7e18b9294df381b0cfc2513))
* **web:** LYCM-502 — opt-in custom reading font ([cef4e2b](https://github.com/Einlanzerous/lyceum/commit/cef4e2b1e8b64852f354a857707a091e900d09e4))
* **wrappers:** LYCM-300 cross-platform shells + backend base-URL/CORS seam ([4a47b97](https://github.com/Einlanzerous/lyceum/commit/4a47b976ca1eaf794a15d8ad46c4ac4780a2df6b))


### Bug Fixes

* **library:** LYCM-56 uniform cover framing to match the cover source ([94bc300](https://github.com/Einlanzerous/lyceum/commit/94bc3002cf754a1106bc5115e71e5846931ab371))
* **web:** generate device_id without crypto.randomUUID in insecure contexts ([c59c7df](https://github.com/Einlanzerous/lyceum/commit/c59c7dfbebf2680bbd6dbc933c040de44817d33f))
* **web:** keep the hatch texture off real cover art ([08bb689](https://github.com/Einlanzerous/lyceum/commit/08bb689ba644c07eab7e53f2753e103da7cc5b6f))


### Maintenance

* gitignore local example_docs sample books ([d4d144a](https://github.com/Einlanzerous/lyceum/commit/d4d144afb60742f9135e796588da5c40b920e424))
* **wrappers:** remove superseded Capacitor Android shell ([bc004ab](https://github.com/Einlanzerous/lyceum/commit/bc004ab006ddcda6c84c7ed81c9439dbff7730b0))
