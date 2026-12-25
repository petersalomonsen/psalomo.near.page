near-api-js-compat
==================

Drop-in replacement for the old near-api-js browser bundle, for apps that load it with a script tag and use
`window.nearApi`. It is near-api-js 0.45.1, the last version that is compatible with 0.36.0 for these apps, with the
wallet parts replaced by [NEAR Connect](https://github.com/hot-dao/near-selector).

- Function calls without a deposit are signed with the local key, and everything else by the wallet.
- The page reloads after a sign in or a wallet transaction, like when returning from the old web wallet.
  `transactionHashes`, `errorCode` and `errorMessage` are added to the URL.
- Sessions from the old web wallet still work. The user picks a wallet the first time a deposit is needed.
- The local key may spend up to 1 NEAR on gas. 300 Tgas calls reserve 0.3 NEAR, more than the usual 0.25.
- `rpc.mainnet.near.org` and `rpc.testnet.near.org` are replaced by the FastNEAR endpoints.

Development
-----------

    npm ci && npx playwright install chromium
    npm run build
    npm run snapshot   # downloads the contract, pages and tokens from mainnet
    npm test           # runs the on-chain pages against near-sandbox
    npm run preview    # serves the pages with the local build. Real wallets, real transactions!

Updating the on-chain pages
---------------------------

The pages were updated on 2026-12-25 this way. A new npm release within the version range updates the library in all the
apps, so this is only needed again for changing the URL.

Eight pages referred to the old library, and `/shaderdemo1` called the deprecated `rpc.mainnet.near.org` directly. The
transactions are signed by `psalomo.near`, since `upload_web_content` only accepts calls from the contract account.

1. Try the pages with real wallets using `npm run preview`.
2. Publish to npm, and check that the jsDelivr URL works. Use a URL with a version range, such as `@0` or `@1`.
3. `npm run snapshot && npm run pages -- <library url>` writes these to `pages-out/`:

   | Script | Transaction |
   | --- | --- |
   | `1-first-page.sh` | One `upload_web_content` for `/musicspacetrail.html` |
   | `2-remaining-pages.sh` | One transaction with eight: `/`, `/play`, `/shaderdemo1`, `/transfercredits.html`, `/nftparts1/index.html`, `/nftmusic/1/index.html`, `/nftmusic/2/index.html`, `/nftmusic/3/index.html` |
   | `rollback.sh` | Restores all the pages |

   The scripts use [near-cli-rs](https://github.com/near/near-cli-rs), which asks how to sign before sending. Keep a
   copy of `pages-out/`, since the rollback can't be generated again after the pages have been updated.
4. Run the first script. Sign in, buy a credit and sign out on the live page.
5. Run the second script, and check the other pages.
6. Replace the URL in the HTML sources in `contracts/assemblyscript/public_html` too, so that later uploads keep it.

When signing with a Ledger, use an up to date NEAR app and enable blind signing in its settings, since the pages are too
large to be shown on the device. Each page in the second transaction is approved separately. Disable it again afterwards.

