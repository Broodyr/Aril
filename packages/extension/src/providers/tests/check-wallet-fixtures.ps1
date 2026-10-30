# Fork (WP6): checks your real seed's BTC, ETH and DOT addresses as the fork
# derives them, against independent derivation and against the addresses in
# wallet-fixtures.local.json (copy wallet-fixtures.example.json and fill in
# what your other wallets show; leave unknown ones empty).
# The seed is read masked, kept only in this process's environment for the
# run, and never written to disk or history. Needs PowerShell 7.1+.
$ErrorActionPreference = 'Stop'
$extension = Resolve-Path (Join-Path $PSScriptRoot '../../..')
$env:ENKRYPT_FIXTURE_MNEMONIC = Read-Host -Prompt 'Seed phrase' -MaskInput
Push-Location $extension
try {
  npx vitest run -c ./configs/vitest.config.mts src/providers/tests/wallet-fixtures.test.ts
} finally {
  Pop-Location
  Remove-Item Env:ENKRYPT_FIXTURE_MNEMONIC
}
