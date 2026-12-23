<div align="center">
  <img src="design/icon/icon.png" alt="" width="128">

  <h1>Aril</h1>

  <p>A multichain wallet for Firefox, forked from Enkrypt and cut down to what it needs.</p>
</div>

An aril is the casing around a pomegranate seed. This one is around a seed phrase: Bitcoin, Ethereum and other EVM chains, Solana, Polkadot and more, from the same recovery phrase.

It is a personal project. What it changes compared with Enkrypt, and why, is in [SPEC.md](SPEC.md).

## Build

You need Node 22.18 and Yarn (`corepack enable`).

```sh
yarn install
yarn build:all
cd packages/extension
yarn build:firefox # or build:chrome
```

The extension is then in `packages/extension/dist`. The build for a release, which can be reproduced byte for byte, is described in SPEC.md (WP0).

## Test

```sh
cd packages/extension
yarn test
```

## Names

Websites, stored data and the add-on's ID still use `enkrypt` (for example `window.enkrypt`). Those stay: sites look for them, and Firefox would see an add-on with another ID as a new one with an empty wallet.

The icon and its source are in [design/icon](design/icon).

## License

[MIT](LICENSE). Aril is based on [Enkrypt](https://github.com/enkryptcom/enKrypt) by MyEtherWallet, and isn't affiliated with or supported by them.
