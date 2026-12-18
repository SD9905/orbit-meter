# AGENTS.md — OrbitMeter (Stellar Hacks: Full Orbit)

Quick instructions for judges and AI coding agents inspecting or running OrbitMeter.

## Repository Layout
- `contracts/orbit-meter/` — Rust Soroban smart contract (`soroban-sdk 30.1.0`) implementing policy-scoped AI agent payment allowances, native XLM SAC escrow, per-call caps, expiry, instant kill-switch refund, and `#[contractevent]` logging.
- `docs/` — Static, zero-backend live Stellar Testnet console (GitHub Pages ready) talking directly to `https://soroban-testnet.stellar.org` and `https://horizon-testnet.stellar.org`.
- `scripts/verify-testnet.mjs` — Automated live Testnet RPC & Horizon verification suite.
- `scripts/verify-ui.mjs` — Headless Chrome (Playwright) verification against live Stellar Testnet RPC.

## One-Command Verification
```bash
# 1. Run all 8 Soroban Rust unit tests
cargo test

# 2. Verify live deployed Stellar Testnet contract state, Horizon balances & Soroban events
npm install && npm run test:rpc

# 3. Launch the live Testnet Web Console locally (opens at http://localhost:8080)
npm run serve
```

## Live Stellar Testnet Deployment
- **Contract ID:** `CDY6NBDSDVRM37K3GWLEB5NTA67CYO3RA7AWEPGUV3XXO6XE5GWE5WEK`
- **Network:** Stellar Testnet (`Test SDF Network ; September 2015`)
- **Token:** Native XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`)
- **Explorer:** https://stellar.expert/explorer/testnet/contract/CDY6NBDSDVRM37K3GWLEB5NTA67CYO3RA7AWEPGUV3XXO6XE5GWE5WEK
