# Enkrypt Fork — Spec

**Goal:** a personal fork of Enkrypt (MEW's MIT-licensed wallet extension) that meets Broodyr's wallet requirements, installed as one signed add-on on Firefox desktop and Firefox for Android.

**Baseline:** `enkryptcom/enKrypt` @ `cd60f949` (2026-09-01), extension v2.19.0. Everything marked **✅ verified** below was confirmed by reading that commit's source. Everything marked **❓ check** still needs a hands-on test.

---

## 0. Before anything else: where your BTC should live

Enkrypt does **not** use the standard BTC path. It derives native SegWit (`bc1q…`, P2WPKH) addresses on the BIP-49 path:

```
upstream:  m/49'/0'/0'/0/<i>   + P2WPKH      ✅ verified (providers/bitcoin/networks/bitcoin.ts; keyring adds 1 to pathIndex per account)
standard:  m/84'/0'/0'/0/<i>   + P2WPKH      (Trust Wallet, Sparrow, SubWallet, BlueWallet…)
```

Consequences:
- Importing your Trust Wallet seed into **upstream** Enkrypt shows a *different* BTC address than Trust Wallet does, and doesn't show the SubWallet derived address (`m/84'/0'/1'/0/0`) either.
- Funds on the Enkrypt path are still recoverable elsewhere, but only in a wallet that lets you combine a custom path with a script type (Sparrow can: P2WPKH + `m/49'/0'/0'`).

**Decision for this fork (WP4, revised 2026-10-30):** each fork BTC account is a full BIP-84 account, `m/84'/0'/<n>'`, with a receive chain and a change chain, like Sparrow, Electrum or BlueWallet. Then:
- "Bitcoin Account 1" = `m/84'/0'/0'`. Its address (receive #0) is your Trust Wallet BTC address, and it is the same wallet Sparrow shows for `m/84'/0'/0'`.
- "Bitcoin Account 2" = `m/84'/0'/1'`, whose receive #0 is the SubWallet derived address. Accounts 3… follow.
- Earlier plan (one receive address per account on `m/84'/0'/0'/0/<i>`) was dropped: it can't give change its own address without fork-only state.

**Practical upshot:** the 0.1532 BTC shows up either way. On `m/84'/0'/0'/0/1` it's receive #1 of Bitcoin Account 1 (found by the gap scan). On the SubWallet derived address (`m/84'/0'/1'/0/0`) it's Bitcoin Account 2, which restore discovers automatically.

---

## 1. Requirements vs upstream

| # | Requirement | Upstream status | Fork work |
|---|---|---|---|
| R1 | BTC | ✅ verified (P2WPKH, non-standard path, see §0) | WP4 |
| R2 | ETH | ✅ verified (`m/44'/60'/0'/0/<i>`, MetaMask-compatible) | none |
| R3 | DOT | ✅ verified: **Asset Hub DOT** network exists (`assethub-dot.ts`, ED 0.01 DOT, prefix 0). Keys are sr25519 with polkadot-js paths: account 0 = root `""`, then `//0`, `//1`… Max sends use `balances.transferAll(to, false)` (empties and reaps the account, no dust); normal sends use `transferKeepAlive` (can't drop below the ED). | none; keep Asset Hub as the default DOT network |
| R4 | USDC on Base | ✅ verified: Base is in MEW's token-balance API list (`assetinfo-mew.ts`, `tbName: 'base'`), which returns every ERC-20 the address holds that has market data. USDC qualifies, so it should appear automatically. | ❓ confirm once funded; fallback import `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| R5 | Token import | ✅ verified (EVM custom tokens) | none |
| R6 | Firefox desktop extension | ✅ verified (MV3 Firefox manifest, min Firefox 140 / Android 142, own ID `enkrypt-minified@broodyr`) | WP0: unlisted signing |
| R7 | Android | ⚠️ Not an app. Plan: same signed XPI in Firefox for Android. UI is a **fixed 800×600 desktop popup** ✅ verified (`ui/action/App.vue`) | WP5 |
| R8 | Chrome (nice-to-have) | ✅ upstream builds for Chrome | optional: Chrome Web Store requires a paid dev account; or load unpacked |
| R9 | Dark mode everywhere | ❌ none upstream; ported from the earlier WIP (see WP2) | WP2 |
| R10 | Multiple accounts from one seed | ✅ verified: "Add account" increments the index per chain family (keyring `pathIndex`) | BTC: each account is a BIP-84 account (WP4-B) |
| R11 | BTC change to fresh address | ❌ verified: change goes **back to the sending address** (`send-transaction/index.vue` pushes the remainder to `addressFrom`); every send also spends **all** UTXOs of the account | ✅ WP4-B |
| R12 | BTC Max button | ✅ verified: Max sets amount = balance − fee, so the tx has one output and no change. **Bug:** the fee is sized for 2 outputs, so Max overpays by one P2WPKH output (31 vB, ~25% of a 1-in/1-out tx). | WP4-D |
| R13 | Exact amounts | ⚠️ Partial: amounts use BigNumber (no float bugs), but display rounds balances below 1 to **6 dp** and 1–10k to **4 dp** (`libs/utils/number-formatter.ts`). BTC needs 8. | WP3 |
| R14 | Custom BTC fee rate | ❌ only 4 presets from `bitcoiner.live`; if that API fails, the fallback is **5–25 sat/vB** (an overpay when the network is quiet) | WP4 |
| R15 | No telemetry | ⚠️ Amplitude analytics with an opt-out screen (`libs/metrics`) | WP1 |
| R16 | All balances in one list | ❌ verified: the assets view (`ui/action/views/network-assets`) only shows the selected network; the sidebar's "All Networks" is just a network-list filter | ✅ WP7: Portfolio view, the landing screen |

---

## 2. Work packages

### WP0 — Repo, build, signing
- Fork to your GitHub. Upstream pins **Node 22.18** (`.nvmrc`, `Dockerfile`). `yarn install`, `yarn build:all`, `yarn build:firefox`.
- The local checkout's `origin` is enkryptcom itself: rename it to `upstream` and add your fork as `origin`.
- **Change the Gecko ID** in `src/manifest/manifest.firefox.ts` (`browser_specific_settings.gecko.id`) to your own, e.g. `enkrypt-minified@broodyr`. Rename the add-on (name/short_name in `manifest.base.ts`) so it can't be confused with upstream.
- **Raise `strict_min_version` to 128**: dApp injection stays (decided 2026-10-29), and the inject script is a `world: 'MAIN'` content script, which Firefox only supports from 128.
- Sign as **unlisted** on AMO (automated review). AMO wants reproducible builds, so use upstream's Docker recipe (README) and upload the source zip with the XPI. ✅ verified: the recipe is bash-only (`pwd`, `id -u`) and `yarn install` over a Windows bind mount is slow and risks line-ending drift, so run it from **WSL2 Ubuntu with the repo cloned inside the Linux filesystem**. Docker Desktop and Ubuntu WSL2 are already installed.
- ✅ `browser_specific_settings.gecko_android` is set (`strict_min_version` 142.0), for the data consent below rather than for the Android install. Whether the Android install needs anything else is checked in WP5.

**Status (2026-11-02):**
- ✅ Identity: Gecko ID `enkrypt-minified@broodyr`, name "Enkrypt Minified", homepage the fork, `strict_min_version` 140.0 (Android 142.0). `data_collection_permissions` declares `financialAndPaymentInfo` as required: addresses and transactions go to RPC and indexer servers; cloud backups and metrics are off, and no dApp domain leaves the device. AMO requires a consent experience for data transmission, and Firefox's built-in one (driven by that key) exists only from desktop 140 and Android 142, so those are the minimums; supporting older versions would need a custom consent screen. Firefox versions are upstream's version plus a fork release number (`FORK_RELEASE` in `manifest.firefox.ts`, e.g. 2.19.0.1); bump it for every AMO upload, since AMO refuses a version it has seen.
- ✅ Remotes: `upstream` = enkryptcom, `origin` = github.com/Broodyr/Enkrypt-Minified. The repo is published under the Broodyr persona: fork commits were rewritten to `Broodyr <306389888+Broodyr@users.noreply.github.com>` (repo-local git config), and the owner's real name and domain must stay out of the repo.
- **Changing the ID empties the wallet.** Firefox keys an add-on's IndexedDB by an internal UUID it assigns per add-on ID (`extensions.webextensions.uuids`), so a new ID starts with no wallet; the old data stays on disk under the old UUID. In the claude-dev profile the new ID was mapped to the old UUID, so the test wallet carried over. In a normal profile, uninstalling the add-on deletes the wallet (claude-dev keeps it only because `extensions.webextensions.keepStorageOnUninstall` is set there). Keep the ID fixed from now on.
- Release build (reproducible: two runs gave identical file contents). In WSL2 Ubuntu, clone the repo inside the Linux filesystem (e.g. `~/enkrypt-minified`), start Docker Desktop with WSL integration on for Ubuntu, then from the repo root:
  ```sh
  docker build -t enkrypt-build-container .
  docker run --rm -v "$(pwd)":/home:rw --user "$(id -u):$(id -g)" enkrypt-build-container /bin/bash -c "yarn install --silent"
  docker run --rm -v "$(pwd)":/home:rw --user "$(id -u):$(id -g)" enkrypt-build-container /bin/bash -c "cd packages/extension && yarn build:all"
  docker run --rm -v "$(pwd)":/home:rw --user "$(id -u):$(id -g)" enkrypt-build-container /bin/bash -c "cd packages/extension && yarn build:firefox:release && yarn zip"
  git archive --format=zip --prefix=enkrypt-minified-<version>/ -o packages/extension/dist/enkrypt-minified-<version>-source.zip HEAD
  ```
  Upload `packages/extension/dist/release.zip` with the source zip. `build:firefox:release` is upstream's `build:firefox` without the Kadena prebuild (a network fetch that only generates type definitions) and without `get-system-info`, which writes the build machine's CPU, memory and system details into `dist/build-system` and so into the XPI.
  - Run these from a WSL shell. Through `wsl.exe -- bash -lc '…'` from Windows, `$(pwd)` is expanded by WSL's outer shell in the Windows working directory, so the container mounts the Windows checkout: `yarn install` there swapped `node_modules` to Linux binaries (fixed by `yarn install` on Windows). Git Bash also rewrites `/home/...` arguments unless `MSYS_NO_PATHCONV=1`. Use `wsl.exe -d Ubuntu --exec bash <script>`.
  - Docker Desktop must be running: in WSL, `docker` otherwise falls through to an empty `C:\Windows\System32\docker` that exits 0 having done nothing. Call `/usr/bin/docker`.
- Signing history: the first unlisted upload (2.19.0, AMO add-on 3116294) was disabled within minutes as "Deceptive or misleading", most likely Mozilla's crypto-wallet screening, which removes near-copies of real wallets (renamed Rabby clones, Oct 2026). An appeal (personal unlisted fork of MIT-licensed Enkrypt, public source, offer to rename) got it re-enabled within days, with no rename asked. A second manual review then disabled 2.19.0 for missing data consent on Firefox versions before 140; 2.19.0.1 targets 140+ for that; it then waited about a month in human review (uploaded Nov 6, signed early Dec), most likely because of the earlier actions. Expect any later upload to take minutes or weeks, so upload in batches and keep using the last signed version meanwhile. Linter warnings (eval and innerHTML in bundled libraries) were never the reason. If AMO is ever closed off: release Firefox refuses an unsigned permanent install even with `xpinstall.signatures.required` locked to false (claude-dev: `MOZ_REQUIRE_SIGNING`, install error -5); Developer Edition, Nightly and ESR honour the pref.
- ✅ Signed build (2026-12-08): 2.19.0.1 from AMO installs permanently (`signedState` 2, not temporary), survives a Firefox restart, and opens the existing wallet. Installed by script in claude-dev, so Firefox's data-consent prompt wasn't seen; installing from the file should show it. 2.19.0.2 (`FORK_RELEASE` 2, commit `6475093e`) is built for the next upload.

### WP1 — Strip telemetry and bloat (keep the diff small)
Prefer **disabling at the registry level** over deleting files, so upstream merges stay easy.
- ✅ Done: metrics are a no-op (`libs/metrics/amplitude.ts` keeps the interface, sends nothing), `@amplitude/analytics-browser` is removed, Firefox onboarding starts at Create/Restore (no analytics screen), and the "Disable Amplitude Events" toggle is gone from Settings → General.
- Network list: **keep it, minus Kadena, Massa, Ethereum Classic, Polygon zkEVM, Fantom, Degen and Sanko** (revised 2026-10-30; was the full list). With the portfolio view (WP7) it's useful to see every network; pin the ones you use. ✅ Nothing is pinned by default (2026-11-02; `libs/networks-state`, upstream pinned Bitcoin, Ethereum, Solana, Polygon, Polkadot, BNB Smart Chain, Rootstock, Optimism and Arbitrum), so the portfolio covers only networks you chose. Pins already stored are kept; the claude-dev test wallet's defaults were unpinned by hand. Kadena and Massa are removed at the registry level (`libs/utils/networks.ts`, `providers/index.ts`, the Kadena inject script, provider-page routes, account creation), the five EVM networks from `providers/ethereum/networks/index.ts` (their backends were dead or flaky, and Polygon zkEVM is being sunset); all the code stays, unreachable. The other networks are meant to be properly supported (WP10), except small no-name L2s, which stay listed without review.
- ✅ Done: Swap and Buy/Sell buttons removed (assets view and asset detail), NFTs tab removed, "Add hardware wallet account" removed. Their routes and code stay, unreachable, to keep merges small. **Deposit** stays: it's the receive screen (address + QR). Not touched: the DApps tab (a curated list of dApp links on some networks).
- **Ad-like and promo elements**: removed (2026-10-29). Switched off at the source where possible, to keep upstream merges easy:
  - "Updated!" badge in the sidebar header (`app-menu/index.vue`).
  - Solana staking banners (sidebar and Solana assets view) and the survey popup: `libs/banners-state` always returns `false`.
  - "Rate Enkrypt" popup: `libs/rate-state` `showPopup` always returns `false`.
  - "Updates" menu item, dialog and MEW release-notes fetch: `App.vue` no longer calls `updatesStore.init()`, so `updatesIsLoaded` stays `false`.
  - Onboarding "Follow us" links and "How to get started" (`onboard/create-wallet/wallet-ready.vue`).
  - Settings "Bug bounty program" and "About" (the About page was only social links; the page file is left in place, unreachable).
  - Sidebar "New" network tab (`app-menu/components/app-menu-tab.vue`).
  - Still there, by choice: Settings "Contact support" (MEW support) and "Privacy and terms".
- **dApp injection** ✅ verified: on by default for every `http`, `https` and `file://` page. It's added at build time by `configs/vite/transform-manifest.ts` (`contentscript.js` + `inject.js` in the MAIN world, plus web-accessible resources), not in the manifest source. **Kept**: you use dApps. It's the biggest attack surface, so keep the per-site connection approvals as they are.
- `clipboardRead` ✅ verified needed: the "Paste" button in every send address field uses `document.execCommand('paste')`, which Firefox only allows with that permission. Kept; drop it only together with those buttons.
- ✅ Done: **MEW screening removed** (`libs/utils/screening.ts` returns `false`, no requests). Was: every viewed address goes to `partners.mewapi.io/o/walletscreen`, and a flagged address replaces the whole UI with "Access restricted" (seen live with the public `abandon … about` test seed). `isGeoRestricted` fails closed: if MEW's API is unreachable, you're treated as restricted. Make both return `false` and drop the calls.
- ✅ Done: **cloud backups off** (`BACKUPS_DISABLED` in `libs/backup-state/configs.ts`: no listing on restore, no uploads after account changes; the Settings backup entry is gone). Was: restoring a seed queries MEW for account-name backups made with it, so MEW learns which wallet you're restoring. Skip the backup-detected step and the backup upload.

### WP2 — Dark mode
**Status:** ported from the Dec 2025 WIP onto `cd60f949` (branch `dark`, now merged into `main`; the original WIP is kept on `dark-wip`).

What exists:
- `ui/action/styles/theme-vars.less`: the CSS custom properties, imported once (unscoped) by each app root (action, onboard, provider-pages). Light values on `:root`; dark values defined once (`.enkrypt-dark-vars()`) and applied under `prefers-color-scheme: dark` unless `data-theme='light'`, or under `data-theme='dark'`.
- `ui/action/styles/color.less`: Less aliases only (`@primaryBg: var(--enkrypt-primaryBg)`), so the ~170 components importing it emit nothing extra. `@black001`…`@black02` are black-alpha in light and white-alpha in dark, for borders, dividers and hover fills (not shadows).
- Theme setting: "Theme: System / Dark / Light" in the sidebar's ⋯ menu (`ui/action/store/theme-store.ts`), stored in `localStorage['enkrypt_theme']` (absent = system). `public/theme-boot.js` applies it before first paint on every page (inline scripts are blocked by the extension CSP).
- Colour sweep: upstream's v2.16–2.19 restyle (send flow, activity, assets, unlock, dApp popups) mapped to tokens; black-alpha borders and fills across the app mapped to `@black0xx`.

Visual pass (2026-10-29, Firefox, both themes): onboarding (privacy, welcome, restore, phrase, password, backups, ready), lock screen, main assets view, sidebar, ⋯ menu, ETH and BTC send (invalid address, fee picker), activity, account switcher, add account, deposit/QR, settings and General, testnets list. All fine after fixing the switch track and selected-row tint.

Second pass (2026-11-01, Firefox, both themes, every request declined; contrast measured on the typed-data, token approval and watch-asset popups, the rest judged by eye):
- dApp popups seen: Ethereum connect (with account picker), personal sign, typed data (Permit), verify transaction (send and token approval, with transaction data and fee picker), encryption key, decrypt, watch asset; Solana connect, sign, verify; Polkadot connect, sign, verify (with call data), update metadata; Bitcoin connect.
- Polkadot and Solana assets, send, activity and deposit; Polkadot DApps; Ethereum "Add a token".
- Fixed:
  - Typed-data field names were `#073642` on a dark card (1.2:1, nearly invisible). The JSON tree now uses theme tokens.
  - New tokens `@primaryText`, `@infoText`, `@successText`, `@warningText`, `@dangerText` for accent text on tinted cards: dark shades in light, light shades in dark. Used for popup titles and method badges, "Unlimited", "any amount", the fee time, and the watch-asset and add-network warnings.
  - The Approval badge text was white on amber (2.2:1); it's now black.
  - The "Address copied" toast was white on grey in dark (2.6:1); it now uses `@primaryBg`.
  - The search box had a white border on focus in dark.
- `@white` triage: no reachable surface still uses it wrongly. The rest is text on accent buttons or banners, the switch knob, token-icon backings and the network tag badge. The uses in swap, Massa and the backup-detected step weren't changed, as those screens are unreachable.

Not seen:
- Bitcoin sign and verify popups: they refuse unless the site is already connected, and connecting would mean approving.
- Add-network popup: both test RPCs were refused with "RPC not responding". It got the warning colour fix without being looked at.
- Polkadot and Solana in-wallet verify and activity rows: the test wallet has no funds on either. Solana's dApp verify was only seen in its "failed simulation" state.
- Swap, NFT, hardware wallet, Massa and Kadena screens: unreachable since WP1.

Remaining:
1. `@primary` text on dark cards is about 3:1 (the "SOL" unit on the balance card, "Send token", tab labels). Fine for large text; a wider switch to `@primaryText` could go with the accent colour work.
2. `@orange` warning in `custom-evm-token.vue` is 2.5:1 in light (popups are fixed, this one isn't).
3. Remaining literals: about 175 hex values in `.vue` files (many are brand colours or SVG fills) and ~250 `rgba(0, 0, 0, …)` (mostly shadows, which are fine).
4. SVG icons: replace literal fills with `currentColor` where they're monochrome.
5. Optional: an accent colour from your gradient branding.

**Unscoped CSS leaks between providers (found 2026-11-01).** All providers' popups share one bundle, and many components use unscoped `<style lang="less">`. Polkadot's and Kadena's fee components leaked `position: absolute` into every fee row (a long fee ran under the time pill), and other popups' `__error svg` rules put Ethereum's alert icon on its text. Those are fixed by scoping the fee components and overriding the icon.

Audit of the rest (2026-11-01, Firefox): each page's stylesheets were compared with and without the rules from components not on that screen, on Ethereum (connect, sign, typed data, verify, encryption key, watch asset), Solana (connect, sign, verify), Polkadot (accounts, sign, verify), Bitcoin connect, and the send, assets, activity and DApps screens. Bitcoin verify and Ethereum add-network were only opened by route, with no real request; Bitcoin sign, Ethereum decrypt, Kadena's popups and the settings screens weren't measured.
- Fixed by scoping `sol-verify-transaction.vue`, `hardware-wallet-msg.vue`, `dot-verify-transaction.vue`, `transfer-approvetx.vue` and `blind-approvetx.vue`. Solana's and the hardware message's `16px !important` set Polkadot's To address (now its own 14px), and `word-break: break-all` from these files reached Bitcoin verify, watch asset and add network, so names could break mid-word. Polkadot's long call args relied on that leak to wrap, so its `__data-text` now sets `word-break` itself.
- Left on purpose, because screens depend on them. Scoping any of these changes screens that look right today, so each needs the dependent screen given its own rule first:
  - `eth-connect-dapp.vue`'s `!important` block on `.common-popup*` sets the header, button and padding layout of every provider's popups. Without it they lose the equal-width buttons and full-width content. Ethereum's verify popup has its own scoped copy, which can't reach the inner elements.
  - Unscoped `common-popup.less` imports: `sol-verify-transaction.vue` doesn't import it, so its title and network badge use other files' rules.
  - `btc-verify-transaction.vue`'s `verify-transaction.less` is now the only unscoped source of `.provider-verify-transaction*`. Watch asset and add network have no copy of their own, and its rules changed nothing on the other verify popups.
  - `swap-best-offer/index.vue`'s `.container` gives the Ethereum, Bitcoin and Solana send screens their background and shadow (and `position: relative` on assets and DApps).
  - Kadena's, Massa's and Polkadot's send components give those same send screens the avatar and token icon backing and the alert tint. Massa's also sets `object-fit: contain` on Polkadot's token icon. `.ps` scrollbar rules and the `button` reset in `app-menu/index.vue` are shared too.
- Left because they're minor or not provider screens: Swap's `send-address-input.vue` and `send-contacts-list.vue` add a hover glow on To fields and the gap between the contact list's buttons. `modal-new-version` and `modal-rate` share `.rate__wrap`: the rate modal gets its background from the other, and the new-version modal is 360px wide rather than its own 450px; neither was opened. `base-select` and `settings-select` also share selectors, and only `settings-select` is used.

### WP3 — Exact amounts
- In `formatFloatingPointValue`, display up to **the asset's native decimals** (BTC 8, USDC 6, DOT 10, ETH 18), trimming trailing zeros. Keep the compact formatting only for fiat values.
- Send screens: the amount field and "available balance" must show the exact value. Max must fill the exact base-unit amount.
- Tests: 0.15320000 BTC displays as `0.1532`; 0.15324567 BTC shows all 8 digits; 10.717232 USDC shows all 6.

### WP4 — BTC correctness
**Status (2026-10-29):** A and D done, plus WP3. Unit-tested (BIP-84 vectors, send planning, formatter) and checked in Firefox: a new BTC account derives `bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu` (the BIP-84 vector), live mempool.space fees and Bitcoin ETAs show, a custom rate applies ("Custom" label), and a failed fee fetch shows an error and blocks Send. **Not yet done: a live testnet send** (confirm RBF, one-output Max, change; steps in WP6). B and C done (2026-10-30), see below. E is open.
- A: superseded by B: `basePath` is now `m/84'/0'` (testnet `m/84'/1'`), and an account index is a BIP-84 account. Accounts made by upstream (m/49) or by the A-era build (`m/84'/0'/0'/0`) stay single-address.
- D: fees from mempool.space; a failed fetch shows an error and blocks Send unless a custom rate is entered; custom sat/vB field at the bottom of the fee picker; Bitcoin ETAs (~10 min to hours); RBF sequence `0xfffffffd` on every input; `libs/tx-plan.ts` sizes Max for one output and folds sub-dust change (< 546 sats) into the fee. Also fixes upstream's ordinal send, which counted the ordinal's value as fee.
- Known gap: fees assume a P2WPKH recipient output; a Taproot recipient (12 vB larger) gets a slightly lower effective rate.
- Fixed (2026-11-02): while a custom rate is active, the fee picker highlights the custom row instead of a preset tier, and its header and the tiers' differences use the custom fee.
- The big balance at the top of the assets and activity views stayed at its old value after a send; it now refreshes on the way back from the verify screen (all networks).
- A failed scan now rejects instead of reading as balance 0 or empty activity: the assets view shows its error, Activity shows "Couldn't load activity", Send blocks. "Not enough balance" no longer flashes while coins are loading.
- Upstream BTC issues fixed (2026-10-30), checked in Firefox:
  - A failed UTXO or ordinals lookup now shows "Couldn't load your coins…" and blocks Send, instead of looking like an empty wallet.
  - The ordinals filter excludes exactly the inscribed outputs; upstream's misplaced "≤ 1000 sats" check hid small coins, so Max sent less than the balance. Your address still goes to MEW's ordinals service on each lookup (WP4-E).
  - The NFT send toggle is off in the BTC, ETH and Solana send screens.
  - Litecoin/Dogecoin fees never had a silent fallback; a malformed response now errors instead of becoming a zero/NaN rate.

**A. Standard path (required).** Change `basePath` in `providers/bitcoin/networks/bitcoin.ts` from `m/49'/0'/0'/0` to `m/84'/0'/0'/0`.
- This is a **breaking** change for any BTC account created by upstream Enkrypt, which is fine because this fork starts fresh.
- Do the same for `bitcoin-testnet.ts` (`m/84'/1'/0'/0`) so tests run on testnet with the same logic.
- Test: the fork's account 0 = Trust Wallet address; account 1 = Sparrow `m/84'/0'/0'` receive #1.

**B. Change to a fresh address.** ✅ Done (2026-10-30) as proper BIP-84 accounts. (`libs/accounts-state` turned out to be only dApp connection approvals; the one-address limit was in the keyring.)
- Keyring: a BTC base path that stops at the coin type (`m/84'/0'`) derives account `n` as `m/84'/0'/<n>'/0/0`; the account record stores its xpub (`extendedPublicKey`); `sign` takes an optional `addressPath {change, index}`, validated. Signer: `getExtendedPublicKey`, `deriveChildPublicKey`.
- `providers/bitcoin/libs/hd-account.ts`: gap-limit scan (20) of both chains from the xpub. A failed lookup fails the scan (never treated as "unused"). The cache (`BitcoinHDState`: highest used index per chain) only sizes the first request; losing it costs a longer scan, never coins. Scans are shared for 20 s between callers.
- Haskoin API: balance, coins and activity cover all of an account's addresses; balances use MEW's multi-address endpoint (100 per request; confirmed working 2026-10-30) with a per-address fallback and one retry on 5xx; history uses 20 addresses per request.
- Send: change goes to the first unused change address; each input is signed with its own address's key; after a broadcast the change index is marked used so the next send moves on even before the indexer sees it. Deposit shows the first unused receive address (never past the gap limit). Activity merges all addresses; payments between them aren't "incoming".
- Restore: account discovery (BIP-44) adds Bitcoin Account 2, 3… while each has receive history, stopping at the first unused one; capped at 20 s so unlock can't hang.
- Checked in Firefox with the public `abandon … about` seed (mainnet, real history): discovery added the used accounts; the scan followed account 1 to receive #41 and Deposit showed receive #42 (cross-checked by an independent derivation); with fake coins on receive #3 and change #0, a 0.0008 BTC send picked two of three coins, sent change to change #1, and the signed tx (caught before broadcast) had valid signatures from both keys, RBF, and a fee of exactly 1 sat/vB × 209 vB.
- Upstream bugs found on the way, fixed: initAccounts could run twice at once (Enter + click on unlock) and create duplicate accounts; now single-flight, and the lock screen ignores a second unlock. An outgoing tx whose only output is OP_RETURN (no address) crashed the activity list; shown as "(no address)".
- Known gaps: dApps (connect, `signPsbt`) see only the account's own address. A tx that is broadcast but never confirms leaves its change index skipped (harmless unless it happens 20 times in a row). The fix for the duplicate-accounts race is unit-level only: it needs a fresh restore to see live. Cached activity records are never rewritten by upstream's activity cache, only their status.

**C. Coin selection.** Upstream spends **every** UTXO of the account on every send. That's fine for "Max", but it links all your coins and wastes fees on large wallets. Add simple selection (largest-first until covered, or branch-and-bound), unless Max is selected.
- ✅ Done (`selectCoins` in `libs/tx-plan.ts`): branch-and-bound first looks for a set that needs no change output (inputs cover amount + one-output fee, and the leftover after a two-output fee is below dust), preferring the least overpay; otherwise largest-first until covered. Coins worth less than their own input fee are skipped by the changeless search. Max still spends every coin. The fee picker prices each tier with its own selection.

**D. Fees and tx construction.**
- Replace `bitcoiner.live` with `https://mempool.space/api/v1/fees/recommended`.
- Add a **custom sat/vB** input.
- Change the failure fallback from 5–25 sat/vB to "refuse to build the tx; show an error", rather than silently overpaying.
- **RBF** ✅ verified absent: `ui/libs/signer.ts` never sets a sequence, so bitcoinjs uses `0xffffffff`. Set `sequence = 0xfffffffd` on inputs so stuck transactions can be bumped.
- **Max fee bug:** `updateUTXOs` sizes every tx for 2 outputs. Size it for 1 output when Max is selected (or no change will result).
- **Dust change bug:** any remainder > 0 becomes a change output. A remainder below the dust limit (294 sats for P2WPKH) makes the tx non-standard and nodes reject it. Fold sub-dust remainders into the fee.

**E. Backend.** ✅ Decided and built (2026-10-30, `libs/api-fallback.ts`): mainnet BTC stays on MEW's Haskoin node (`partners.mewapi.io`), and uses `blockstream.info` when MEW can't answer. Blockstream sees nothing while MEW works. Checked with unit tests (including that the fallback isn't contacted while MEW answers) and one live pass with a dead primary; not yet seen in the wallet. During an outage, activity shows the newest 25 transactions per address instead of 100.
- Why Blockstream over `api.haskoin.com`: its operator is known, and it runs different software, so it's less likely to fail together with MEW's Haskoin. Why not make it the main backend: the ordinals filter stays on MEW, so two companies would see your addresses.
- Also fixed: only a broadcast answered with a txid counts as sent. Upstream took any answer without an `error` field as success, and MEW's outages answer 200 with only a `message`, so the wallet could report a send that never left. When MEW's answer doesn't say, the transaction goes to Blockstream too; sending it twice is harmless. The txid shape comes from what I recall of Haskoin Store's API, not from a live send: if it's wrong, successful sends also get posted to Blockstream, which answers "already known" (treated as sent).

Hosted options, tried from the extension on 2026-10-30; none hides your addresses from whoever runs it, so this only decides who sees them:
  - **MEW's Haskoin (current):** multi-address, works, occasional 5xx under bursts.
  - **`api.haskoin.com`:** the same API as today's client, so a URL change: balances for 50 addresses in one request, coins and history all answered. Its page doesn't say who runs it.
  - **`blockstream.info/api`:** Esplora. A 45-request scan at full speed got 45 × 200 in 1.7 s. Uses `api-esplora.ts`, without testnet's pacing.
  - **`btcscan.org/api`:** Esplora, 45 × 200 in 7.6 s. `mempool.emzy.de/api` answered one request.
  - **`blockchain.info/multiaddr`, BlockCypher, bitaps:** answer, but a different API shape to write for; BlockCypher's and Blockchair's free limits are tight (Blockchair answered 430 on the first request here).
  - **Not viable:** public mempool.space for a scan: a few scans got 429s and then this IP blocked for about 15 minutes, including mainnet fee rates from the same host. Electrum servers: the usual choice for wallet apps, but they speak raw TCP, which an extension can't open; none of the 9 servers tried answered on the WebSocket port. Trezor's Blockbook: its status page says it is for Trezor Suite only.
  - **Ordinals filter:** stays on MEW whichever is picked, and MEW sees each funded address through it. Hiro now needs authentication, and ordinals.com has its JSON API switched off. Runes lookups: see WP9.
  - Testnet4 only exists on mempool.space here, so that backend spaces requests 1 s apart and shares a scan for 5 minutes; its screens are slow.

**F. Speed up (RBF).** ✅ Built (2026-10-30): `libs/speed-up.ts`, `ui/speed-up-transaction.vue`, a button on pending outgoing BTC transactions in Activity. Planned below; Cancel is built too. Live on testnet4: a Max send replaced with the recipient reduced after consent (`1a5842ee…` gone, `e30844b5…` with the same input, 329 sats on 110 vB), and a normal send paid from change (`c507406b…`, recipient unchanged, 422 sats on 141 vB = the 3 sat/vB picked, the original gone). Adding a confirmed coin (`979405db…`: two inputs from different addresses, recipient unchanged, 626 sats on 209 vB, new change address) and Cancel (`8f3585a5…`: the same two inputs, one output back to the account's next receive address, 888 sats on 178 vB, the original gone) also passed. The replaced original shows as "Replaced". A Cancel's own entry reads "Cancelling", then "Cancelled", with no minus sign and no Cancel button of its own; its Speed up keeps paying the coins back to you. Any other transaction that only pays your own addresses reads "Moving to yourself" / "Moved to yourself". Seen in Firefox with test records; the Speed up of a Cancel is unit-level only. Known gap: if the original confirms first, the Cancel entry stays "Cancelling" until pending entries expire (12 hours).
- Found in that test, fixed: the activity screen never stopped its old 5 s status timers when the list reloaded, and polled replaced sends forever. On testnet that starved every other request; on mainnet it would have been pointless traffic to MEW.
- A **Speed up** button on pending outgoing BTC transactions: same inputs, higher fee rate, the difference taken from the change. Reuses the signer, `feeForSize` and the verify screen.
- Fee rule (BIP-125): the new fee beats the old one by at least 1 sat/vB of the new transaction's size, and no new unconfirmed inputs.
- No change to take from (Max or a changeless send): add another confirmed coin with a new change output; for Max, reduce what the recipient gets, only after an explicit confirmation.
- Change already spent by a later send: refuse and explain, because the replacement would cancel that send.
- Activity: mark the old transaction replaced, or it stays "pending" forever.
- Same mechanics: **Cancel**, one output back to your own next receive address. A race, not a guarantee: if the original confirms first, it stands.
- Same session: don't auto-spend unconfirmed incoming coins (the sender can RBF them away; WP9). Nothing filters them today. Your own unconfirmed change stays spendable.
- Live test on testnet4 (WP6): a low-fee send, Speed up, the replacement confirms, the original disappears.

**G. Coins whose public key is on the chain.** Built 2026-12-03, after the Cloudflare CEO's call (2026-12-02) to treat RSA and elliptic-curve keys as affected, with no public break. A P2WPKH address shows only a hash of its key until it spends; after that, any coin left on it or sent to it later sits behind a published key. That is how the owner's Trust Wallet address ended up: change went back to the address that spent.
- Detection, per address, from the balance scan (no extra requests on Bitcoin): MEW's Haskoin answer has spent when `received` > confirmed + unconfirmed (received counts pending coins too, so a pending spend counts); Esplora (testnet4, Blockstream fallback) when `spent_txo_count` > 0 on chain or in the mempool. Litecoin and Dogecoin (ShapeShift node) have no such figure, so only funded addresses get their history read (40 a page, up to 5 pages, following `cursor`) for a transaction that spends from them. A full page without a cursor, or a failed lookup, is "can't tell", never "safe".
- Assets view (all three coins): a warning card when funds sit on such addresses, with **Move to a fresh address**. It opens Send in a move mode: only the spendable coins on those addresses, Max, the account's next unused receive address as the recipient, and the fastest fee tier (the key is already public, so a quick confirmation shortens any race). Coins with runes or on hold stay and are named. A single-address account (upstream or A-era) has no fresh address, so the card says to send them to a Bitcoin account made by the fork. When an address couldn't be checked, the card says that instead.
- Coins panel (Bitcoin Send): such coins are marked "with public key".
- Checked in Firefox (2026-12-03), mainnet view with MEW's balance and coin answers faked so receive #0 held two coins and had spent: the card showed 0.0015 BTC and its button opened Send with both coins, Max, receive #1 as the recipient and the ~10 min tier; the confirm screen showed one output to that address (not confirmed). Putting one coin on hold moved only the other and the note named it; the hold was lifted afterwards. Both themes read. Real answers matched what the code reads: MEW's balance has `received`, Blockstream's stats have `spent_txo_count`, and the Litecoin node pages history with a `cursor` and lists the spending address in `vin[].addresses`.
- Every coin of an address is spent together (built 2026-12-03, Bitcoin Core's `avoid_partial_spends`): `selectCoins` takes a `groupKey` and chooses among addresses instead of single coins, and Speed up adds a whole address's coins at once (`groupCoins` in `libs/tx-plan.ts`). A send that spends from an address would otherwise leave its other coins behind the key it publishes; it links nothing new, since the address already links them. Costs an input fee per extra coin. A coin worth less than its own input fee stays out (it costs more than it holds). Only for BIP-84 accounts: a single-address account gets its change back on that address anyway. Checked in Firefox with two faked coins on one address: a 0.0003 BTC send spent both (100,000 + 50,000 sats in, 30,000 out, 119,374 change to a fresh change address, 626 fee), where the old selection took the larger coin alone.
- What this can't fix: every spend publishes its key while it waits in the mempool; only a protocol change (BIP-360 and successors) closes that. Taproot (`bc1p`) addresses carry the key in the address itself; the fork never makes them.

### WP5 — Firefox for Android
1. Install the signed XPI on Firefox for Android (release channel supports installing signed XPIs from a file; a recent project documents this for Firefox 142+). ❓ check on your phone.
2. Layout: the popup is hard-coded to **800×600** (`ui/action/App.vue`).
   - **Quick fallback:** under a mobile media query, let the page scale (`<meta name="viewport" content="width=800">` on `action.html`) so it renders shrunk-to-fit. Ugly but usable.
   - **Proper:** below 600px, collapse the left network sidebar into a top dropdown and use a single column. Expect most work in `App.vue`, the network list, the account header, and the send/verify screens.
3. ❓ check on Android: staying unlocked. **Desktop, checked (2026-12-08, signed 2.19.0.1, Firefox 161):** it stays unlocked. With no wallet page open, the background ran on for 6+ minutes and the wallet was still unlocked after 3.5 idle minutes, while every other event-page add-on in the profile had stopped. The cause is upstream's keep-alive in `extension-bridge/src/internal.ts`: `if (chrome) setInterval(chrome.runtime.getPlatformInfo, 20e3)`, and Firefox defines `chrome` too. Enkrypt has no auto-lock timer (it locks only from the menu, or when Firefox closes), so on desktop one unlock lasts the browser session, which is what the owner wants: no auto-lock. The keep-alive is upstream's Chrome workaround working by accident, so it is commented in place: don't narrow `if (chrome)` to real Chrome, or Firefox will unload the background after ~30 s idle and re-lock. On Android, check whether Firefox still kills the background; a biometric re-check there would be acceptable. Original expectation: **expect re-locks:** the decrypted mnemonic and keys live only in the background script's memory (`keyring` `#mnemonic`, `#privkeys`), and Firefox runs MV3 backgrounds as event pages that unload when idle. The Firefox manifest says `persistent: true`, which Firefox most likely ignores for MV3. If it re-locks, options are keeping the background alive while unlocked (an open port from the popup) or a short-lived session-scoped key cache; both need a security look.
4. ❓ check: QR scanning for addresses. It's probably absent; add it later if wanted.

### WP6 — Verification (do not skip)
**Status (2026-10-30):** the automated part is done. Your-seed check, live sends and the restore test are yours to run (they need your seed or funds); tick them below.

**Automated (part of the normal test run):**
- ✅ `packages/extension/src/providers/tests/wallet-fixtures.test.ts` (in the extension, not `packages/keyring`, because it uses the networks' own base paths and address display): for accounts 1–3, the fork's keyring derives the same BTC addresses (receive #0–2, change #0), LTC and DOGE addresses (receive #0, change #0), ETH addresses and DOT addresses as independent code that shares nothing with Enkrypt's signers (@scure/bip32 + bitcoinjs-lib for BIP-84, @scure/bip32 + @ethereumjs/util for `m/44'/60'/0'/0/<i>`, `@polkadot/keyring` for `""`, `//0`, `//1`). For `abandon … about`: the BIP-84 vectors (receive #0 `bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu`, receive #1, change #0) and MetaMask's first address `0x9858EfFD232B4033E47d90003D41EC34EcaEda94`. Base uses Ethereum's path and signer, so the Base address is the ETH address.
- ✅ Already there: `providers/bitcoin/tests/bip84.derivation.test.ts` (keyring accounts, xpub, per-address signing), `providers/polkadot/tests/derivation.test.ts`, and the WP3 amount table in `libs/utils/number-formatter.test.ts` (0.1532, 0.15324567, 10.717232).

**Your seed (local only, nothing is committed):**
1. Copy `wallet-fixtures.example.json` to `wallet-fixtures.local.json` in the same folder (gitignored) and fill in what your other wallets show; leave unknown ones empty (their tests are skipped):
   - `btcAccount1Receive0`: Trust Wallet's BTC address
   - `btcAccount1Receive1`: Sparrow (P2WPKH, `m/84'/0'/0'`) receive #1
   - `btcAccount2Receive0`: SubWallet's derived BTC address
   - `eth0`: Trust Wallet's ETH address
   - `dot0`: Nova or Talisman root address (Polkadot format, starts with 1)
2. Run `pwsh packages/extension/src/providers/tests/check-wallet-fixtures.ps1` from the repo root. It reads the seed masked, keeps it only in that process's environment for the run, and prints only addresses.
- [ ] All match, and the independent cross-check passes on your seed.

**BTC on testnet4 first (free, same send code as mainnet).** MEW's Haskoin testnet node is gone ("Service Unavailable"), so the testnet network now uses mempool.space's Esplora API on testnet4 (`libs/api-esplora.ts`). Use a **throwaway wallet** anyway: testnet has its own keys since WP10 (`m/84'/1'/<n>'`), but test transactions are public and don't need your seed.
1. Create a new wallet in a test Firefox profile, pick **Bitcoin Testnet4** in the sidebar's testnets, and take the `tb1…` address from Deposit.
2. Get coins from a faucet (`coinfaucet.eu/en/btc-testnet4` or `mempool.space/testnet4/faucet`; they need a CAPTCHA or login, so you do this step).
3. Run the checks below on `mempool.space/testnet4`:
- [x] Send with change (2026-10-30, `f519e7bc…`): two outputs, change to a fresh address, RBF (`fffffffd`), 141 sats on 141 vB = the 1 sat/vB picked. The confirm screen showed the same fee.
- [x] A second send (`806a9fac…`): spent the change coin, which proves signing with a change address's key on a live network; change moved on to yet another address.
- [x] Max (`1a5842ee…`): one output, no change, 110 sats on 110 vB; 224,702 sent + 110 fee = the exact balance.
- [x] Activity shows each send with the right amounts; balance matched the explorer after each send. mempool.space answers 429 after about 38 requests in a row and Firefox's requests to it then hang for minutes, so testnet only now uses a gap limit of 3 (about 12 requests a scan; test coins don't need to restore elsewhere).
- [x] Speed up with no change and no other coins: asks before reducing the recipient; the replacement evicts the original.
- [x] Speed up paid from change: recipient unchanged, original gone.
- [x] Unconfirmed incoming coins aren't spent; Send says why.
- [x] Top balance refreshes after a send, a Speed up and a Cancel.
- [x] Speed up adding a confirmed coin, and Cancel.
- [ ] **Hold a coin (WP9):** set a coin to "Don't spend" under Coins, then send with Max. The explorer shows that coin unspent and the tx spends the others. Send shows the held-back amount. Turn the hold off and the coin counts again. Reopen Send first to confirm the hold was remembered.
- [ ] **Move exposed coins (WP4-G):** only if some coin ever sits on an address that has spent (testnet: send twice to one receive address, then spend one coin). The assets view shows the warning; Move sends only those coins to the next receive address; afterwards the warning is gone and the explorer shows one output to an address with no earlier history.
- [ ] **Speed up with a held coin (WP9; only if a Speed up test has to add a coin anyway):** the held coin isn't the one added.

**Live tests, smallest amounts first.** Do the seed check first: it costs nothing.
- [ ] **BTC send with change** (an amount well below the balance). On mempool.space's tx page: two outputs; the change output's address has no earlier transactions (click it); Features shows **RBF**; the fee rate is the tier you picked. Afterwards the next send's change goes to yet another address.
- [ ] **BTC Max:** one output, no change; the fee rate on mempool.space equals the rate you picked (the fee was sized for one output, WP4-D).
- [ ] **BTC restore in Sparrow** before relying on change: Sparrow with the seed (Native SegWit, `m/84'/0'/0'`) shows the same balance, including the change.
- [ ] **Runes lookup on your real addresses (WP9; sends nothing):** open BTC Send. It loads, and Coins counts your coins with none marked "with runes". In the browser's network tools, `partners.mewapi.io/.../runes/list` appears once per funded address and `wallet-api.unisat.io` doesn't appear at all.
- [ ] **A coin that really carries runes (WP9; only if one ever arrives, or send yourself a cheap one from a runes wallet):** Coins marks it "with runes" and Sparrow shows it on the same outpoint. Send with Max: "Max leaves out…" shows its amount, and on mempool.space the tx doesn't spend it. This is the first time the Unisat step meets a real coin of yours, and your address and IP go to Unisat. To move the runes, restore the seed in a runes-capable wallet.
- [ ] **Dust warning (WP9; only if a small coin ever arrives on a used address):** Coins flags it as possible dust. A send that would spend it warns first, and "Don't spend" stops the warning.
- [ ] **ETH on Base, then USDC on Base:** the fee shown on the confirm screen is at least what Basescan reports (Transaction Fee, with the L1 fee rows under "More details"); the shown fee is a maximum, so it may be higher, but not lower.
- [ ] **ETH Max on Base:** the tx goes through; what's left is only unused max-fee headroom (cents at most, WP8).
- [ ] **ETH on Ethereum:** a normal send at Recommended confirms within a few blocks (WP8 base-fee fix).
- [ ] **DOT on Asset Hub:** a keep-alive send, then a send-all. Subscan shows the amounts the wallet showed. Send-all from an account that also holds USDC keeps 0.01 DOT and says so (WP8).
- [ ] **USDC on Asset Hub with less than fee + 0.01 DOT:** "Not enough DOT for the network fee", Send disabled (WP8).
- [ ] **dApp `approve`** (a testnet dApp, or decline on mainnet): the TO row shows the spender, not the token contract (WP8).
- [ ] **LTC send with change, then DOGE** (WP10; a few cents each): on the explorer two outputs, the change address has no earlier transactions, and the fee rate is about what the picker said. After the send, note whether the top balance drops at once or only once it confirms (MEW's node gives no unconfirmed figure, so this hasn't been seen), and whether a second send right away refuses or reuses the coin.
- [ ] **LTC and DOGE Max:** one output, no change.
- [ ] **SOL send to a new address** (WP10): the recipient gets exactly the amount. Solscan shows no second transfer, and the fee paid equals the fee shown.
- [ ] **SOL Max:** the account ends at exactly 0 (a fake balance couldn't reach the RPC client, so this has never run).
- [ ] **SOL send leaving less than the rent minimum:** refused with the message, not a raw simulation error.
- [ ] **SPL token send (USDC on Solana)** to an address that has the token and to one that doesn't; the second shows the account's rent in the fee.
- [ ] **Solana dApp** (decline on mainnet): the SOL row is your own change; an `approve` shows the control warning.
- [ ] **Substrate activity** (WP10): after the Asset Hub send above, Activity moves it from pending to success within a minute or so, and an older incoming transfer is listed. On Acala, Karura, Bifrost Kusama, Unique or Pendulum, Activity says there's no history source rather than showing an empty list.
- [ ] **Bifrost token send** (WP10; a little vDOT or similar, plus BNC for the fee): the token is listed with its right balance and goes through `tokens.transfer`; the recipient's balance rises by the amount shown. This has never run: upstream's send threw.
- [ ] **Bifrost Kusama:** Send's token list shows the tokens, and BNC reads "BNC", not "BNCKusama".
- [ ] **Acala address** (WP10): the address shown starts as polkadot.js shows it for Acala (prefix 10). Send a little ACA, then a little of a token such as LDOT: fee shown equals fee paid in ACA.
- [ ] **Existential deposits** (WP10) on Kusama, Vara, Bifrost and Pendulum: a send to an empty address below the chain's minimum (0.000333 KSM, 1 VARA, 0.01 BNC, 0.001 PEN) is refused with that figure; one just above goes through. Max keeps that figure when the account can't be emptied.
- [ ] **Token with a lock** (Acala or Bifrost, only if you ever hold one): Max offers the unlocked part and goes through.
- [ ] **Native send on each remaining chain, smallest amount:** Polkadot and Kusama relay (balances moved to Asset Hub in the migration, so these read 0 unless funded again), Asset Hub Kusama, Astar, Unique, Karura. Signing is checked against every node without broadcasting (WP10), but none has confirmed a block.
- [ ] **Scroll ETH send, then Max** (WP10): the fee shown is at least what the explorer reports (L2 plus L1), and Max goes through. Before the fix the fee shown left out about 99% of the cost.
- [ ] **opBNB BNB send, then Max:** same check. This chain takes the legacy path and has an L1 fee.
- [ ] **zkSync ETH send, then Max:** the fee shown is a maximum and the explorer's is well below it (a refund is normal). After Max, what's left is that refund.
- [ ] **Abstract ETH send** from your own key: goes through as a normal transaction, fee covered as on zkSync.
- [ ] **Arbitrum ETH send, then Max:** shown at least what's charged, about twice at most, no longer 20x. Note any "max fee per gas less than block base fee" refusal (nothing is lost; resend): that would mean the headroom is too small.
- [ ] **Mode or Fraxtal:** Recommended shows a fee in millionths of ETH, not 1 gwei's worth, and Economy is not dearer than Recommended. The tx confirms.
- [ ] **Celo CELO send, then Max:** CELO is listed once, not again as a token; the fee shown covers what's paid.
- [ ] **Linea ETH send:** confirms at Recommended. A contract call with a lot of data is the case to watch: Linea prices tips by size, and the node refuses a tip that's too low.

**Restore test:**
- [ ] BTC in Sparrow (one wallet per account: `m/84'/0'/0'`, `m/84'/0'/1'`…), ETH and Base in MetaMask or Rabby, DOT in Nova. Each shows the same balances from the seed alone.

### WP7 — Combined portfolio view
A home screen listing every non-zero balance across all pinned networks and all accounts, with a total.
- Building block (✅ verified): every network class implements `getAllTokens(address): Promise<BaseToken[]>` (`types/base-network.ts`), so the view is a loop: for each pinned network → for each account of that network's signer type → `getAllTokens`, then merge.
- EVM data source (✅ verified, `providers/ethereum/types/evm-network.ts`): `getAllTokens` → `getAllTokenInfo` uses the network's `assetsInfoHandler` (MEW's token-balance API for Base and Ethereum), then appends the user's imported custom ERC-20s from `TokensState`, skipping any whose contract the API already returned. So Base USDC shows up either way. Networks without a handler fall back to RPC for the native balance plus the network's hard-coded token list.
- Watch out: that fallback drops tokens whose **formatted** balance is `'0'`, so a tiny balance can vanish under the current rounding. WP3 fixes this as a side effect.
- Accounts are per chain family (BTC, EVM, Substrate keep separate account lists), so group rows as **network → token**, with the account shown when you have more than one.
- Row: token icon, symbol, network badge, **exact** amount (WP3 formatter), fiat value. Tapping a row opens the existing per-network asset detail, so send and receive flows are reused unchanged.
- Totals: one fiat total at the top. Hide zero balances, with a toggle.
- Performance: run fetches in parallel with a concurrency cap (~4), cache results with a short time-to-live, and show per-network loading and error states so one slow RPC doesn't block the list. Fetch only pinned networks.
- Make it the default landing view, with the existing per-network view still one tap away.
- Option for the control: a "Portfolio" tab in the sidebar's network tabs, where the removed "New" tab was (All / Pinned / Portfolio).

**Status (2026-11-02): ✅ built.**
- Data: `libs/portfolio/index.ts`, free of Vue so it's unit-tested (`index.test.ts`: merge order, zero filter, totals, failed and loading networks, concurrency cap, timeout, cache). Per pinned network, `getAccountsByNetworkName` gives the accounts, then `getAllTokenInfo` per account (it carries balance, fiat and icon, which `getAllTokens` drops). At most 4 lookups in flight, each cut off after 30 s so a hung RPC can't hold a slot. Successful lookups are cached 60 s for the popup's lifetime; the refresh button bypasses the cache.
- Merge: network (pinned order, so nothing jumps while loading) → token (largest fiat first; contract match ignores case, native coins and Substrate assets match by symbol) → account. The account name shows when the network has more than one. A loaded network with nothing to show is left out; zero balances (base units) are hidden unless "Show zero balances" is on (remembered in `localStorage['enkrypt_portfolio_show_zero']`). Tokens without a price show "No price" rather than $0.
- Errors: a rejected lookup marks the network as failed, with the reason and a Retry; rows from the network's other accounts still show. The total names the networks it leaves out. Failures are never cached.
- View: `ui/action/views/portfolio` (route `portfolio`). Total at the top, then the network groups with a subtotal and a loading spinner each; rows have the token icon with a network badge, symbol, exact amount and fiat value. Layout is one flexible column, so a narrow (WP5) version needs no structural change.
- Control: not the tab option above. The All / Pinned tabs filter the sidebar list and are hidden when the sidebar is collapsed, so "Portfolio" is its own entry above the search box (an icon when collapsed), highlighted while the portfolio shows; no network is highlighted then. The network list is 46 px shorter for it.
- Landing: opening the popup or unlocking goes to the portfolio (`App.vue` `init`); an init from inside a network's views (account added, renamed, imported) stays there.
- Tapping a row: `App.vue` selects the row's account (`domainState.setSelectedAddress`) and network, and opens `assets/<network>?asset=<key>`; the assets view opens that token's existing detail dialog once, so Send is reused unchanged. The account switch skips `onSelectedAddressChanged`, which would also mark the account approved for the current tab's site.
- Checked in Firefox (2026-11-02), dark and light, sidebar expanded and collapsed: with the real test wallet (9 default pinned networks, all zero: empty state, then rows with the toggle on), and with faked MEW balances: Ethereum 1.234567890123456789 ETH + 10.717232 USDC, Optimism 0.02 ETH, Polygon failing then retried. Total, subtotals, loading and error states, Retry, row → USDC detail with Send, and back to the portfolio from cache all worked. Not seen: the account label (the test wallet has one account per family; covered by unit tests).
- ✅ Fixed (2026-11-02): lookups that turned a failure into a balance of 0, which read as an empty network here and in the per-network view:
  - Blockscout (`assets-handlers/blockscout.ts`; Rootstock, Syscoin NEVM, Rollux) answered any error with a native balance of `0x0`. It now rejects on HTTP errors, bad JSON and missing fields. An address the explorer has never seen is still 0: Rootstock and Syscoin answer it with `coin_balance: null`, Rollux with a 404 `{"message":"Not found"}` (checked live). Upstream's catch-all was also what made those unused addresses work, so dropping it alone would have shown every unused address as failed.
  - BTC single-address lookups (imported keys; seed accounts already rejected): Haskoin (`api.ts`) now goes through `getAddressStats`, which rejects on failure and on mainnet falls back to Blockstream; Esplora (`api-esplora.ts`) no longer catches to `'0'`. Callers already handled rejections, as Ethereum's lookup and BTC seed accounts reject.
  - Tests: `providers/ethereum/tests/blockscout.test.ts`, plus single-address cases in the Esplora and fallback tests. Checked in Firefox: the unused test address on Rootstock loads as 0; a faked 502 shows as an error in the portfolio (with the reason) and as "Loading assets failed" in the Rootstock view.
- ✅ Real-case token symbols (2026-11-02): ERC-20s show as stETH, cbBTC, USDC instead of STETH/CBBTC. MEW's handler (`assetinfo-mew.ts`) took symbols from CoinGecko's market data, all lower-case, and the views upper-cased them in CSS. It now reads each token's own `symbol()` through `api.getTokenInfo` (three `eth_call`s), kept for good per network and contract in `libs/token-symbols-state` (IndexedDB `TokenSymbolsState`), so a token costs those calls only the first time it's seen. Lookups run in parallel, and one shared between accounts loading at once. Only the casing is taken: an on-chain symbol that differs in more than case (e.g. bridged USDC's `USDC` vs CoinGecko's `usdc.e`) keeps CoinGecko's, upper-cased. A failed lookup is not stored and falls back to the upper-cased CoinGecko symbol, so the balances never fail over it; tokens whose `symbol()` returns `bytes32` (MKR) fail that way every load. Native coins use `network.currencyName` (xDAI now shows as such). Solana (same handler) was left out and upper-cased; since 2026-11-10 it takes the casing from the mint's metadata, all mints in one request (see Solana). Dropped the upper-casing on token symbols in the assets list, asset detail, portfolio row, send process amount and EVM Send button title, and the `small-caps` on the send token picker (all six providers' copies, since the unscoped rule leaks between them), the send token list and the verify amount. Headers and labels keep theirs. Tests: `libs/token-symbols-state/index.test.ts`. Checked in Firefox with faked MEW balances (stETH, cbBTC, USDC on Ethereum), dark and light: portfolio, assets list, stETH detail, and Send (token picker, token list, "Send 0.5 stETH" button). Not seen: the verify screen's amount, as the fee check blocks the unfunded wallet before it.

---

### WP8 — Review the ETH, Base and DOT code paths
The BTC review (WP4) found design-level problems, not just edge cases. ETH, Base USDC and DOT sit on the same seed, so give their send and balance paths the same reading before trusting them with funds. For each, check what happens on failure (an error vs a silent fallback or an empty-looking wallet) and compare amounts with an independent source.
- **ETH / Base (EVM):** fee estimation (EIP-1559 tip and max fee, any hard-coded fallbacks; Base's L1 data fee is part of the cost), Max for the native coin (fee headroom, leftover dust), ERC-20 sends (decimals, the amount actually encoded, Max = exact balance), nonce handling and replacing a stuck tx, the token-balance source (MEW API, see WP7) and what a failed lookup shows, and how dApp signing and approvals are displayed.
- **DOT (Asset Hub):** fee estimation, `transferKeepAlive` vs `transferAll` (R3) and the existential-deposit checks around Max, what a failed balance or fee lookup shows, and that the sr25519 path matches Nova/Talisman (WP6).
- **Output:** fix what's wrong in the fork, and add each finding to the live tests in WP6.
- Do this together with WP9's EVM and DOT parts: same files, same session.

**Status (2026-10-30): done.** Unit-tested (fee tiers, DOT spendable/send-all/fee maths, DOT paths vs polkadot-js, decoder addresses; 62 pass) and checked in Firefox with the reset `abandon … about` wallet: Base activity loads; the Base fee includes the L1 data fee (cross-checked against Base's RPC and fee oracle); the Ethereum fee loads with no L1 part; DOT account 1 is the polkadot-js root address; DOT Max with 0 DOT shows amount 0, the fee and "Not enough DOT for the network fee"; a dApp `approve` shows its spender (declined, nothing sent). Live sends are WP6.

EVM findings, fixed:
- Base-fee tiers used BN.js `muln(1.25)`, which truncates fractions per 26-bit word: "×1.25" was ×1.216 at 1 gwei. Now integer percent.
- Fees started from the latest block's base fee, not the next block's (already known from `eth_feeHistory`), so Economy had no headroom. Now the next block's.
- Base L1 data fee: a failed oracle call counted as 0 (fee shown too low; Max then rejected). Now the L1 fee is 0 only when the oracle contract doesn't exist (non-OP-stack chain); on Base a failure blocks Send with "Couldn't estimate the network fee". A failed estimate on the send screen used to just grey out Send; it now says why.
- A failed fee or gas lookup at "Confirm and send" (and in the dApp popup) left a spinner running forever (the dApp never got an answer). Now shows the error.
- dApp `approve`: TO showed the token contract, never the spender. Now the spender, with "<site> asks you to let the address below (TO) spend N TOKEN".
- dApp `eth_sendTransaction` signed for whatever `chainId` the site sent, while the popup showed the active network (fixed 2026-11-09). With a custom network on the site's own RPC, a "test coin" send could be signed for mainnet and replayed there. A chain ID other than the active network's is now refused (`libs/transaction/chain-id.ts`, unit-tested, not seen in Firefox).
- Decoded addresses lost leading zero bytes (`0x00ab…` shown as `0xab…`). Padded.
- A failed `decimals()` lookup fell back to 18: the dApp popup showed 100 USDC as 0.0000000001, and `wallet_watchAsset` could save a token with wrong decimals. Now raw base units of an "unknown" token, and watchAsset refuses.
- Base activity was always empty: Etherscan's free API no longer serves Base ("Free API access is not supported for this chain"), and any API error looked like "no activity". Base now uses `base.blockscout.com` (Blockscout then sees your Base address, as eth.blockscout.com does for ETH), and errors show "Couldn't load activity". Optimism, Arbitrum, Arbitrum Nova, Gnosis and Scroll also moved to Blockscout, Blast to Routescan (all checked from the extension). No free source was found for BSC, Linea, Sonic, Fraxtal, Polygon zkEVM and X Layer (Sonic and Fraxtal need an Etherscan API key); they show "Couldn't load activity" instead of an empty list, as do the small networks whose explorers are gone (Sanko, Degen, Rollux testnet, Cytonic).

EVM, checked and fine or decided:
- ERC-20 sends encode `toBase(amount, decimals)` from the typed string (exact); Max = the exact base-unit balance. The verify screen shows the same value that's encoded.
- Max ETH: amount = balance − (gas limit × max fee + L1 fee); the unused max-fee headroom stays behind (inherent to EIP-1559; cents at most).
- Decided, no L1 buffer for Max on Base: the L1 fee is re-estimated at confirm, but if it rises before inclusion the node rejects the tx ("insufficient funds for l1Fee + l2Fee + value"). Nothing is lost; resend. OP's docs prescribe no buffer.
- **Speed up and Cancel (built 2026-11-09):** a pending send from this account gets both buttons in Activity on every EVM network. Both sign another transaction with the same nonce (`libs/transaction/replace.ts`, `ui/replace-transaction.vue`, unit-tested). Speed up repeats the original; Cancel sends 0 to yourself with the node's gas estimate (21000 when there is none). Fees are the picked tier's, never under geth's minimum of +10% on every fee field; the L1 fee counts on Base, OP and Scroll. A Max send can give up part of its amount for the higher fee only after consent; token sends and contract calls are refused instead. Sends now keep their signed transaction in the activity record (send screen, dApp popup, swap legs), so the dialog rebuilds exactly what was sent; older entries use the node's copy. An EVM send with no receipt whose nonce a mined transaction used reads "Replaced" (seen on two polls 5 s apart), also after a replacement made elsewhere; before, it read "Sending" until it expired after 12 hours.
  - Live on Sepolia (stuck sends made by rewriting the fee data the page read, so the max fee was 1 wei under the 17 wei base fee): Speed up of `0xd33a3da2…` → `0x1819a560…` mined, the original "Replaced"; Cancel of `0x290022b1…` → `0x6218790b…` (0 SEP to self) mined, "Cancelled". Setting a replaced entry back to pending in storage: the nonce check marked it "Replaced" again within about 10 s. Cancel's switch from a 21000 floor to the estimate is unit-tested only (Sepolia charges 12000 for a plain send).
  - Found in that test, fixed: Sepolia's activity source (Rivet's `flume_` API on MEW's node) no longer answers; Sepolia now uses `eth-sepolia.blockscout.com`. And a failed activity lookup hid this wallet's own records, so a stuck send couldn't be reached; the list now shows them under "Couldn't load the full history (…). Showing what this wallet sent."
  - Follow-up, same day: a pending EVM send this wallet signed (it has `signedTx` and a nonce) no longer expires from Activity after 12 h; it stays until mined or replaced (`isKept` in `libs/activity-state`). The dialog's tiers use the send screen's names (Economy / Recommended / Higher priority / Highest priority). EVM sends to yourself read "Moving to yourself" / "Moved to yourself" like BTC (`isSelfSend`, set by the send screens and every EVM explorer handler), and Cancel is hidden on them.
  - Not done: no custom nonce or custom gas field (the replacement covers the stuck-tx case). A stuck send this wallet didn't record (sent from another wallet, after a restore) can't be cancelled from the wallet. Swap legs aren't handled specially: the built-in exchange is disabled in this fork's UI. Fee tiers are still a fixed max fee from the send screen.
- eth_sign is signed as personal_sign (prefixed), so a dApp can't get a raw-hash signature. Typed-data permits show token, spender and amount.

DOT findings, fixed:
- Asset (USDC) sends never checked DOT for the fee: with 0 DOT Send was enabled and failed with a raw `1010` error. Fees are withdrawn keeping the account alive, so now DOT ≥ fee + locks/ED is required ("Not enough DOT for the network fee").
- Sends used `free`, which includes frozen DOT (staking/governance locks, on Asset Hub since the migration). Now the spendable balance (free − max(frozen − reserved, 0)); Max shows what `transferAll(to, false)` will actually move: it keeps locks, and keeps the 0.01 DOT ED when the account can't be reaped (e.g. it holds an asset). `libs/transferable.ts`.
- Native DOT was recognised by name/symbol, so an asset named "Polkadot"/"DOT" got DOT's Max and fee handling. Now by type.
- Failed balance or fee lookups left a spinner or a silently disabled Send; now an error. The asset minimum-balance warning named DOT's ED; it now names the asset's `minBalance`, and no longer subtracts the DOT fee in the asset's units.
- Every Asset Hub asset without an account was queried again one by one (hundreds of RPC calls per load); now 0.

DOT, checked and fine or decided:
- Paths match polkadot-js/Nova: sr25519 from the mnemonic's mini-secret, account 1 = root `""`, account 2 = `//0` (unit test against `@polkadot/keyring`).
- Fees: `paymentInfo(...).partialFee` of the real extrinsic, no fallback.
- Normal sends are `transferKeepAlive` (can't reap); asset Max is `assets.transfer` of the whole balance (any dust goes to the recipient, not burned).
- Over-strict, kept: sending any asset to an address with no DOT is refused, also for sufficient assets like USDC that could create the account.
- Balances shown in the asset list are still `free` (locked DOT included); only send uses spendable.

### WP9 — Landmines: what can arrive at your addresses, and what the wallet then does
Anyone can send any asset to your addresses. The danger isn't receiving it but what the wallet does next: **destroys or gives away value** (worst), **misleads** you (fake values, look-alike addresses), or **hides** it (recoverable elsewhere, least bad). Review per chain family, not per token: all ERC-20s on all ~60 EVM networks share one code path. Scope is the families you hold.
- **BTC**
  - **Inscriptions (ordinals, BRC-20), audited 2026-11-02:** filtered per address through MEW's ordinals service; a failed lookup blocks Send (WP4). Every funded receive and change address is checked. MEW's list leaves out BRC-20 mints and transfers that are already used: compared with Xverse on two public addresses, MEW listed 3 of 48 inscriptions found in the 1,200 coins checked on one and 16 of 17 on the other, and all 46 missing were BRC-20 mints (36) or transfers (10). **Decided:** keep MEW and accept this. Used ones no longer carry tokens, so spending one moves only a worthless inscription, and the one live transfer inscription I could confirm is on the list. That's one example, not proof. Closing the gap would send every funded address to Xverse too. Also fixed: an empty page from MEW made the lookup ask forever; it now fails, which blocks Send.
  - **Runes: decided and built 2026-11-02.** A coin carrying runes would be spent as plain BTC, and by protocol default its runes go to the first non-OP_RETURN output, i.e. the recipient. Such coins are now left out of every send, including Max and Speed up. Small coins stay spendable: the owner rejected a size limit because it strands real money. To move runes, restore the seed in a runes-capable wallet.
    - **Data source (owner approved):** `libs/filter-runes.ts`. MEW's proxy gives a count per funded address (`ordinals/btc/runes/list`; it strips the details). Only when the count is above 0 does Unisat's wallet API say which coins (`wallet-api.unisat.io/v5/runes/list`, then `utxos` per rune). Nothing is cached, because a stale "no runes" could spend a coin that has just arrived; a failed request is retried once.
    - **What they learn:** MEW already sees these addresses. Unisat sees nothing while you hold no runes; if an address does, it sees that address, your IP, and timing that links addresses looked up together. No key or account is involved. Anyone can cause that lookup by sending you a rune, though they can't see the result. MEW's proxy looks like a front for Unisat (same response shape, Unisat's error text and links), so Unisat may already see your addresses from MEW's IP; that's an inference, not something MEW states.
    - **Compared 2026-11-02, from public test addresses:** Xverse's keyless backend (per-coin data by rune name, sees every funded address, 9.9 s on a large address). Without a key or payment: Xverse's documented API (402), Unisat's open API (refused), Ordiscan (402), Hiro (403), ordinals.com (Cloudflare challenge). Magic Eden answered 503. Best in Slot, Maestro and OrdinalsBot didn't connect from here. Keys tie lookups to an account, which is why none was chosen. Unisat and Xverse listed the same 77 runes on a test address, and every coin in a 12-rune Xverse sample was on Unisat's list.
    - **Failures block Send:** an unexpected answer from either service, MEW counting runes that Unisat doesn't list, or coins that don't add up to the rune's balance while the list isn't full.
    - **More than 500 coins of one rune on one address:** Unisat's coin list silently stops at 500 per rune and has no paging, so a full list that falls short of the balance is treated as cut off. Asking again wouldn't help, so every coin on that address is held back and the panel says why, while the rest of the account stays spendable. Those coins need a runes-capable wallet.
    - **A stuck send can always be replaced:** a failed lookup doesn't stop Speed up or Cancel. Cancel only spends the original's coins, so it does no lookup. Speed up carries on from its own coins and says it can't add others.
    - **Held-back amount:** Send shows what the balance counts but can't be sent, e.g. "Max leaves out 0.00036546 BTC (0.00000546 with runes, 0.0003 on hold, 0.00006 inscribed or unconfirmed)".
    - **Known gaps:**
      - An attacker could send more than 500 coins of one rune to an address, at a cost of at least about 165,000 sats (330-sat coins) plus fees, to hold back whatever else is on that address until you move it with another wallet.
      - A coin that has just confirmed may not be indexed yet, so it could be spent during that short window. Requiring two confirmations was rejected: all incoming money would wait about 20 minutes to cover a rare case. The ordinals filter has the same gap, and its 60 s cache from upstream can lengthen it and repeat a failure for up to a minute.
      - Neither service is a documented public API, so they can change without notice; that blocks Send rather than risking coins.
      - dApp `signPsbt` isn't filtered: a site can name any coin, so read what you sign. Fixed 2026-11-09: it signed with whatever sighash type the site set on an input and never showed it, so a NONE or SINGLE|ANYONECANPAY signature let the site redirect the coin after the popup showed harmless outputs. Our inputs are now signed with ALL only; anything else shows a warning and disables Sign (`libs/psbt-sighash.ts`, unit-tested, not seen in Firefox).
      - Other protocols on coins (Alkanes and so on) aren't checked.
  - **Dust sent to used addresses, decided and built 2026-11-02:** Sparrow-style warning on a coin of 1,000 sats or less whose address has other history. It warns and never excludes a coin by itself: co-spending publicly links addresses, but the coin is still yours. Selection is unchanged (the changeless search skips uneconomic coins, largest-first adds them last). Single-address accounts from upstream have no scan, so they never show this.
  - **"Don't spend this coin", owner approved and built 2026-11-02:** a Coins panel in BTC and testnet Send lists the account's spendable coins with a per-coin switch, off by default and reversible. Held coins stay out of selection, Max and Speed up, and the held-back amount is shown. Holds are stored per network on this device only (`libs/coin-holds.ts`), so a restore elsewhere starts with none.
  - **Checked 2026-11-02, Firefox with faked data (unit tests cover selection with rune, held and dust coins, Max and lookup failures):**
    - With coins on receive #0, receive #1 and change #0, MEW was asked about all three and Unisat only about the one with runes.
    - A signed Max send (broadcast caught) spent only the four spendable coins, for exactly their total minus the fee.
    - A normal send picked the two largest spendable coins and sent change to a fresh address.
    - A hold survived a rebuild, changed Max, and could be turned off again.
    - MEW failing, Unisat failing and a short coin list each blocked Send with a visible message.
    - With 500 listed coins falling short of a rune's balance, only the coins on that address were held back: Max spent the other three coins (50,700 sats minus the fee).
    - Each opening of Send asked MEW again, once per funded address.
    - With rune lookups failing and a faked pending send, Speed up offered a replacement paid from change and said it couldn't add coins. Cancel offered its replacement and made no rune lookups. Neither replacement was signed in this check.
    - **Not seen:** a real coin carrying runes in the wallet (WP6). The services' real answers were only checked on public addresses, from the extension.
  - Unconfirmed incoming coins: not auto-spent since 2026-10-30 (the sender can RBF them away); your own unconfirmed change still is. Seen live before the fix: a send spent the faucet's unconfirmed coin.
- **EVM (ETH, Base)**
  - Spam and phishing tokens: unknown tokens are listed (at $0, via `getTokenInfo`), names can carry URLs. **Decided (2026-10-30):** no fake prices: a priced token's name, symbol and price all come from CoinGecko by contract address, so a look-alike contract gets $0 and its own on-chain name. A token whose metadata lookup fails is not listed. Hiding tokens is not built (a later feature); spam stays visible at $0.
  - Address poisoning: **checked (2026-10-30)**. "Recently sent" only records your own sends. Activity lists only transactions you're from/to (`txlist`), so third-party `transferFrom` spoofs don't appear; an outgoing token transfer shows the decoded recipient. Unsolicited 0-value transactions to you do appear as "Received 0 ETH" from their sender (seen on Base); never copy an address from activity. Shortening shows 4+6 hex characters.
  - Look-alike flag (2026-11-10, every chain): an Activity row whose other party starts and ends (4 characters each, ignoring case and `0x`/`bc1q`) like an address you've used, without being it, says "Looks like an address you've used. Don't copy it." "Used" means your recent sends, your accounts and the successful sends this account signed in the list, so a scammer can't make their own address count. Nothing is hidden or greyed: the money is in the balance either way. `libs/look-alike`, with tests; seen in Firefox (both themes) with a faked dust sender imitating a real recipient. Limits: only the loaded history is compared, and an imitation matching just 3 characters at one end isn't flagged.
  - Token quirks on send: Max = exact balance (WP8). The wallet only encodes `transfer(to, amount)` and doesn't read a return value, so no-return tokens (USDT-style) send fine; a fee-on-transfer token delivers less than the amount shown; a rebasing balance can change between Max and inclusion (the tx then reverts, fee lost). Reverting `decimals()`: see WP8 (no longer falls back to 18).
  - Same symbol on different chains or bridges: labels come from CoinGecko by contract, so bridged USDbC shows CoinGecko's own name for it, not "USDC". ❓ check once funded.
  - Incoming ERC-20 transfers never appear in activity (only `txlist` is fetched); balances still show them. Least bad (hides).
  - Received NFTs and assets on unlisted EVM chains are invisible but sit on standard keys (`m/44'/60'`), so MetaMask or Rabby recovers them.
- **DOT (Asset Hub)**
  - **Corrected (2026-10-30):** every `assets`-pallet asset you hold is listed, with its on-chain name and symbol; only USDC (1337), USDt (1984) and DED (30) get a price and icon. Assets are permissionless, so anyone can send a fake "USD Coin"; unknown ids now show as "#<id> <name>". `foreignAssets` (bridged ETH etc.) stay invisible, recoverable in Nova.
  - Existential deposit and sufficiency: fixed in WP8 (Max on an account holding assets keeps 0.01 DOT and says so; the asset warning uses the asset's `minBalance`). Receiving a non-sufficient asset needs DOT for its deposit; the send screen refuses asset sends to an address without DOT.
  - Fees are paid in DOT: fixed in WP8 ("Not enough DOT for the network fee").
- **Other Substrate chains (WP10, reviewed 2026-11-01; live tests in WP6 still to run):** Astar's `assets` pallet is permissionless too, so it gets the same "#<id> <name>" labels. Acala, Karura and Bifrost list only tokens their governance registered, so fakes aren't the risk there. What goes unseen stays recoverable with the same keys: Acala and Karura's ERC-20 tokens, and every token on Pendulum.
- **Other named EVM chains (WP10):** same code path as ETH and Base, so the items above apply as they stand. Fee differences are in WP10.
- **Reviewed, live tests still to run:** Solana, Litecoin and Dogecoin (WP6). The ordinals filter is Bitcoin-only, so inscribed coins on Litecoin and Dogecoin would be spent as plain coins.
- **Output:** a fix or a documented decision per item, and live tests in WP6 for anything fixed.

### WP10 — Support the remaining chains
**Decided 2026-10-30:** Kadena, Massa, Ethereum Classic, Polygon zkEVM, Fantom, Degen and Sanko are cut (WP1). Everything else should be properly supported, except small no-name L2s. "Supported" means: keys restore in a standard wallet, a WP8/WP9-style review of send and balance failures, and live tests added to WP6. Until a chain is done here, don't hold assets on it.

Audit (2026-10-30), by family:
- **EVM** (59 networks after the cuts): keys are standard `m/44'/60'`, so MetaMask or Rabby restore them on any chain. Done: BSC, Rootstock, Rootstock testnet and Viction (and the cut Ethereum Classic) no longer override the base path, which made Add account create a non-standard key that appeared on every EVM network. About 26 networks have no token detection (received tokens stay invisible until imported, still recoverable).
- **Substrate** (13): same paths as DOT (polkadot-js root, then `//<n>`); only DOT is tested for derivation. Reviewed below.
- **Solana** (1): keys match an independent SLIP-10 derivation at Phantom's path `m/44'/501'/<n>'/0'` (accounts 1 and 2). Backend up.
- **Litecoin, Dogecoin:** had Bitcoin's keys until this work; see below.
- **Backends down on 2026-10-30:** Ethereum Classic and Polygon zkEVM (MEW's websocket for each), Degen and Sanko (small L3s); Fantom answered 503 once. All five are cut. The other sampled mainnet backends answered.

**Status (2026-11-01):** every chain is reviewed and fixed. Live sends are in WP6 and still to run, so don't hold more than test amounts on any of them yet.

**Litecoin and Dogecoin keys, done.** Each coin has its own accounts, full BIP-84/BIP-44 like Bitcoin's: `m/84'/2'/<n>'` and `m/44'/3'/<n>'`, created at the next unlock, with account discovery on the two new coins (one 20-second cap shared with Bitcoin's). Testnet got its own too, `m/84'/1'/<n>'`, without discovery. A seed account now shows only on the coin in its path; imported keys still show on all four. Unit-tested against an independent derivation of three accounts on the public seed and the published first addresses (`ltc1qjmxnz78…`, `DBus3bam…`), and seen in Firefox on the test wallet (accounts created on those paths, no duplicate testnet account). The test coins moved to the new testnet account first (`16708297…`, 110 sats).

**Litecoin and Dogecoin sends, done.** `api-ss.ts` now extends the Haskoin API class, so balance, coins, change, activity and sends are the code Bitcoin uses.
- **Balances always read 0 (fixed):** MEW's node stopped sending `unconfirmedBalance`, and upstream's sum most likely threw on it, and a catch answered 0. From reading the code, not from running the old build.
- **Fees (fixed):** upstream added a flat 10–20 sat/vB, so 21 when Litecoin wanted 1. Now the node's own estimate, which makes the tiers equal when the network is quiet. Live on 2026-10-30: Litecoin 1 sat/vB, Dogecoin about 1,003 (50,639 for its fast tier, about 0.11 DOGE on a normal send).
- **Failures (fixed):** a failed balance, coin or history lookup looked like an empty wallet. MEW answers errors with a 200 and a `message`, which is now treated as an error. A broadcast only counts as sent with a txid; the shape of a successful answer comes from what I recall of ShapeShift Unchained's API, not from a live send.
- **Checked in Firefox with fake coins:** a 10 DOGE send signed through the real screens, with the broadcast intercepted. The signature on the P2PKH input verified separately; two outputs, change to a new address, RBF set, 225 bytes against 226 estimated, and outputs plus fee add up. A scan of an empty account takes about 5 s (one request per address, 44 in all).
- **Known gaps:** MEW's node reports only confirmed coins, so a pending incoming payment isn't in the balance and your own unconfirmed change can't be spent until it confirms. Whether the balance drops right after a send hasn't been seen. No Speed up or Cancel on these two, though sends signal RBF. dApp approvals still carry between the BTC-family networks: a site approved on Bitcoin that switches network gets the Bitcoin key's address on that network.

**Solana, done.**
- **Wrong amount signed (fixed):** the transaction was rebuilt in the background on every keystroke, and Send signed whichever build last finished. Typing an amount and pressing Send quickly could sign the previous one. Now only a build made from what's on screen can be signed.
- **Hidden payment (fixed):** upstream used a token account's rent for plain SOL sends and topped up any recipient below it, so sending to a new address paid them about 0.002 SOL more, labelled as a fee. Now they get the amount; an amount too small to open a new address is refused.
- **Max (fixed):** the fee was estimated without a compute limit, then the verify screen set one, so the real fee was lower. By Solana's rules a sliver left in an account below the rent minimum should make the transaction fail. A plain transfer now carries its limit from the start (seen live: 5,050 lamports). Not run with real funds.
- **Other send fixes:** leaving less than the rent minimum is refused with a message. Token amounts above 2^53 no longer crash the build, and transfers use `transferChecked`, which refuses wrong decimals and is what Token-2022 mints with extensions require. A failed lookup of the recipient's token account no longer reads as "they have none". A failed balance or build lookup shows an error. The available balance is exact, not the header's display value.
- **dApp popup (fixed):** the SOL row read another account's balance (`accounts[1]`) against yours. Tokens leaving through a closed account or a change of owner weren't shown at all. A warning now says when a transaction approves a spender or changes an owner, which is how drainers work: nothing moves in the simulation. Failed lookups used to leave the popup stuck, or the site waiting forever. Priority fees are no longer added to a partly signed legacy transaction, which voided its signatures. A sign-in message naming another site now warns.
- **Decided:** unknown token decimals show raw base units (upstream guessed 9). Priority fee stays at "high"; if that lookup fails it's 0, which can be slow but costs nothing.
- **Activity history (fixed 2026-11-09):** upstream had no history source, so Activity listed only sends made from this wallet: no incoming transfers, nothing after a restore. It now comes from the wallet's own node (MEW's, so no new service sees the address): the last 50 signatures of the address and of each of its token accounts (a token transfer names the token account, not its owner), then each transaction's balance changes. One row per transaction: what left the account if anything did, else what arrived; a token send that also paid rent for the recipient's account shows the token; SOL amounts exclude the fee. A failed send shows the amount it asked for; a send to yourself reads "Moved to yourself". A transaction where nothing of yours moved and you didn't pay is skipped (mentions, failed sends to you). That keeps out spoofs that only mention you, but poisoning dust that really arrives is listed, as are spam tokens, as on EVM; see the look-alike flag below. Token labels follow the asset list (CoinGecko by mint when priced, else the on-chain name at $0, else the shortened mint). Seen in Firefox with a public address's history swapped in: 36 rows, USDC priced, about 3 s. (That check said unpriced tokens showed their on-chain names; they couldn't have, see token names below.)
- **Token names (fixed 2026-11-10):** upstream's `getTokenInfo` (DAS `getAsset` through `cacheFetch`) sent no `Content-Type`, and MEW's node answers 415 without `application/json`, so every Solana token-name lookup failed, in Firefox as well (checked). Effects: a wallet holding any unpriced token got a rejected asset lookup (one failure rejected them all; what the screen showed then was not checked), history labelled them by address, and the sign screens' token names failed too. The header is sent now, and the asset list and history ask for all mints in one `getAssetBatch` instead of one request each. A held token without metadata is listed by its shortened mint; an unpriced token whose symbol is SOL (spam such as "SOLANA.COM ASDF") is labelled by its mint, so it can't read as SOL received. Priced tokens take their casing from the mint's metadata symbol, stored for good like the ERC-20 ones. Checked by running the real asset handler against a public address: 4 priced and 4 unpriced tokens, names and casing right, one request for all names. Not covered: a token transfer to a token account you have since closed.
- **Known gaps:** Balances are summed over all of a token's accounts but sends use the main one, so Max fails if a token sits in a second account. The fee shown for token sends is a maximum. Token-2022 accounts with extensions cost a little more rent than shown. An approve or owner change is warned about from the instruction itself, so one made inside another program isn't.
- Checked by unit tests (rent rule, compute limit, control warnings on legacy and versioned transactions, the SOL row, closed accounts, amounts above 2^53). In Firefox: the Send screen builds and shows the fee. The rest needs funds (WP6).

**Other Substrate chains, done.** All 13 read live on 2026-11-01. Most of the WP8 fixes already applied, because every chain shares one send screen and `libs/transferable.ts`. What differed:
- **Activity was empty on every Substrate chain, Asset Hub included (fixed):** Subscan now refuses requests without an API key, and has dropped Acala, Karura, Unique and Bifrost Kusama altogether. The refusal read as "no activity", and sends stayed pending for 12 hours whatever had happened to them. Activity and send status now come from Nova Wallet's public indexers, which give incoming transfers and history after a restore as well. Decided: Novasama then sees which addresses you look up, as Blockscout does on EVM. A paid or free Subscan key is the alternative, but it would have to sit in the extension's code.
- **No history source:** Acala, Karura and Bifrost Kusama (Nova doesn't index them), Unique and Pendulum (listed, but their indexers don't answer). Activity says so, as on the EVM networks without a source, and doesn't list your own sends there either: check those on the chain. Assets-pallet transfers show with the chain's own name and decimals; a token transfer the chain can't describe gets no row rather than a wrong amount.
- **Bifrost tokens (fixed):** on Bifrost the token list upstream read is empty, and on Bifrost Kusama it holds 9 old entries, so vDOT and the rest never showed. Sending any token threw, because Bifrost has no `currencies` pallet. Now 84 and 48 tokens are listed from `currencyMetadatas`, and sends use `tokens.transfer`. Each kind of token builds and prices on the live nodes; none has been sent.
- **Existential deposits (fixed):** four had drifted from the chain: Kusama 10x too low (a send the chain then refuses), Vara and Bifrost (both) 10x too high, Pendulum 1000x too high (sends refused that would work). The send screen now reads the chain's value; the config is only a fallback, corrected too. Unique's is a real 0.
- **Acala's address format (fixed):** it had prefix 12, which is Polymesh's, not Acala's 10. Same key and same funds, but other wallets and exchanges would see a foreign-looking address.
- **Dead backends (fixed):** Bifrost's and Westend's nodes were gone. A node that's down used to leave a spinner forever, on balances and sends alike, because the connection retries without ever failing; it now fails after 20 seconds with an error. Explorer links on Acala, Karura, Bifrost Kusama and Unique pointed at 404s, and Pendulum's redirected to an unrelated website. Unique now uses Uniquescan; the other four open polkadot.js Apps on that chain, which can't take a hash, so the link lands on the chain's page rather than the transaction.
- **Smaller (fixed):** token locks now count in Acala, Karura and Bifrost sends and Max (upstream offered the whole balance, and the send failed). The fee warning named DOT on every chain. Bifrost Kusama's coin read "BNCKusama". Westend's address link pointed at the extrinsic page.
- **Checked, fine:** the wallet's signing steps against all 13 nodes without broadcasting, using the public `abandon … about` key: each answers "can't pay" (the signature is good, the account is empty), and a deliberately wrong signature answers "bad signature". One Asset Hub Kusama run answered "bad signature" and four repeats didn't; a reorg of the block the signature refers to would explain it, but that's a guess. Fees come from `paymentInfo` on every chain, for native sends, send-alls and each token kind. Every chain has the current balance fields, so `libs/transferable.ts` applies unchanged. Decimals match.
- **Decided, known gaps:** Pendulum lists only PEN: it has 24 registered tokens, but a handler is more than a small chain earns for now, and they're recoverable with the same keys. Acala and Karura's ERC-20 tokens are also unlisted. The relay chains' balances moved to Asset Hub in the migration, so Polkadot and Kusama read 0 there for most accounts; that's correct, not a failed lookup. Acala and Bifrost can pay fees in other tokens when the native coin runs out, but the send screen still asks for the native coin (over-strict, as with assets to an address with no DOT). A token sent to a new address below its own minimum fails on-chain with the fee lost; the screen only checks the sender's side. Karura's EVM side wasn't priced live.
- Checked by unit tests (`substrate-chains.test.ts`: prefixes against the SS58 registry, deposits, token lists and sends, activity mapping and errors, connection failures) and against the live nodes and indexers. Not yet looked at in Firefox: that needs an unlock, and the send screen's new paths need funds.

**Named EVM chains, done.** The fee formula compared with real transactions on each chain; 15 chains also through the real code.
- **Scroll (fixed):** it charges an L1 fee from its own oracle, about 100x the L2 fee of a plain send (2.6e-7 against 2.7e-9 ETH), and upstream showed none. Max then failed. The oracle counts the signed bytes, so the estimate adds a signature's worth: on four real transactions it came out 3–10% above the receipt, while the unsigned bytes came out at half to two-thirds of it. A failed lookup blocks Send, as on Base.
- **opBNB (fixed):** its base fee is 0, so it takes the legacy path, which never added the L1 fee: about a third of the real cost. Now included, at the confirm step too.
- **Where L1 is most of the fee (fixed):** the gas price at confirm is the total minus a fresh L1 estimate, so a small rise could leave almost nothing for gas, or a negative figure. It now never goes below the going price. On a normal send you may pay a hair over the figure shown; on Max the node refuses and nothing is lost.
- **The 1 gwei tip (fixed):** where recent blocks show no tips, upstream used 1 gwei. On quiet OP-stack chains (Mode, Fraxtal), which really charge it, that was about 1000x the going rate. On Arbitrum, zkSync and Abstract, which ignore tips, it overstated the fee 20x and left that much behind on Max. It's now the node's own suggestion, or four base fees for headroom (Arbitrum's base fee more than doubled within seconds in the sample), and no higher than 1 gwei unless the node asks. Arbitrum's maximum dropped from 21x the real fee to about 2x. Economy could also come out dearer than Recommended; it now takes the lowest percentile that pays.
- **Blast (fixed):** its node answered "no available nodes"; now `rpc.blast.io`.
- **Celo (fixed from reading, not seen):** the coin is also an ERC-20 at `0x471E…`, with the same balance. If MEW's list includes it (Cloudflare blocks checking that from here), it counted twice, and Max on it reverts because the fee comes out of the same coins. Now filtered out. Since Celo became an L2 its L1 fee is 0 (the oracle and receipts agree), and the fee formula covers what's paid. Sends pay in CELO; Celo's fee-currency transactions aren't used.
- **Checked, fine:** zkSync's estimate includes the data cost: about 178,000 gas for a plain send, from 11 funded senders. The limit is prepaid and the unused part refunded (a real token call: limit 177,052, used 104,482), so the shown fee covers what's charged and Max should work, leaving the refund behind: at most about 0.00004 ETH at today's prices, since the shown figure is about 5x the charge at the base fee. Abstract is the same stack, but recent senders there are all smart accounts, so it wasn't estimated from a plain account. Arbitrum and Nova fold L1 into gas. Linea needs no oracle: `linea_estimateGas` asked a 0.038 gwei tip for a plain send and the wallet offers more, with the same 21,000 gas. Polygon's tips stay above its 25 gwei minimum; Immutable's at its 10 gwei. BSC and Core have a 0 base fee and take the legacy path correctly. Unit-tested in `fee-models.test.ts`.
- **Decided:** no L1 buffer on Scroll or opBNB either, as on Base: if L1 rises before inclusion the node refuses a Max, nothing is lost, resend. Linea prices tips by data size, so a large dApp call may be refused until retried; plain sends and ERC-20s aren't near that.
- **Out of scope:** the small L2s (Derive, Forma, Gravity and the like). Those on the OP stack get the L1 fee through the same oracle anyway.

Found on the way, fixed: the Activity view polled transaction status with the API of the network it was first created with, so a reload on that tab sent BTC hashes to an EVM node. A list arriving after leaving the tab started timers nothing stopped.

One hang, not reproduced: the first send after adding a testnet account stayed on the spinner for over a minute with nothing broadcast, and the retry after a page reload went straight through. The signing request seems to have got no answer. Watch for it.


## 3. Open hands-on checks

Settled from source (2026-10-29), see the ✅ notes above: Base USDC detection, BTC add-account path, BTC Max output count, RBF, DOT send-all, dApp injection, Docker on Windows.

Still open (install **unmodified** upstream Enkrypt first):
- [ ] Does Firefox for Android install the signed AMO listing of upstream Enkrypt? How does the 800×600 UI render?
- [ ] Does the wallet stay unlocked across the event page unloading on Android? (Desktop: yes, it never unloads; see WP5 item 3.)
- [ ] Optional: confirm upstream's BTC account #1 in Sparrow (P2WPKH, `m/49'/0'/0'`).

## 4. Recovery map (after the fork's changes)

| Chain | Fork account `i` path | Restores in |
|---|---|---|
| BTC | BIP-84 account `m/84'/0'/<i-1>'` (receive `…/0/<j>`, change `…/1/<j>`) | Sparrow, BlueWallet, Electrum, any BIP-84 wallet (one wallet per account); Trust shows account 1 receive #0 only |
| LTC | BIP-84 account `m/84'/2'/<i-1>'` (receive `…/0/<j>`, change `…/1/<j>`) | Electrum-LTC, any wallet taking a native SegWit Litecoin path |
| DOGE | BIP-44 account `m/44'/3'/<i-1>'` (receive `…/0/<j>`, change `…/1/<j>`) | Any BIP-44 Dogecoin wallet |
| SOL | `m/44'/501'/<i-1>'/0'` | Phantom, Solflare |
| ETH / Base | `m/44'/60'/0'/0/<i>` | MetaMask, Rabby, Trust (i = 0) |
| DOT | sr25519, `""` for i = 0, then `//<i-1>` | Nova, Talisman, polkadot-js (enter the path when importing) |

Your seed is the only backup required. The fork uses only standard BIP-84 paths, so any BIP-84 wallet finds the same accounts and coins.

## 5. Keeping up with upstream
- Work on `main` (the fork's work moved there from `dark` on 2026-10-30); merge `upstream/main` monthly or when security fixes land.
- Keep WP1 removals as registry and flag changes, not deletions, to minimise merge conflicts.
- WP2 and WP4-B will conflict the most; accept that and do those merges by hand. The first port (Dec 2025 → v2.19.0) conflicted in 24 files, almost all upstream's send-screen restyle.

## 6. Out of scope (for now)
Swaps, fiat on/off-ramps, NFTs, hardware wallets, WalletConnect, a standalone Android app, Chrome Web Store publishing.
