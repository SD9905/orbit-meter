# OrbitMeter — Policy-Scoped AI Agent Payments & x402 Allowance Vault

Built for **Stellar Hacks: Full Orbit (December 2026)**, **OrbitMeter** bridges two flagship tracks from Stellar's 2026 Mixtape — **AI Agent Payments (`x402` / pay-per-call rails)** and **Delegated Smart-Account Guardrails** — with a live Soroban smart contract and a zero-backend Stellar Testnet Inspector Console.

---

## The Problem & Who It's For
Autonomous AI agents paying for APIs, price oracles, and web crawls via `x402` on Stellar need **hard on-chain spending guardrails**. Giving an agent direct access to a treasury key means a single prompt injection or retry loop can drain the entire account.

**OrbitMeter** lets any human or treasury (**Principal**) escrow native XLM (or any Soroban SAC token) into a scoped **Agent Policy** with four deterministic on-chain guardrails:
1. **Per-Call Cap (`max_per_call`):** Blocks runaway single-request charges (`OrbitError::ExceedsPerCallCap`).
2. **Total Escrow Cap (`budget_cap`):** Guarantees the agent can never spend more than its allocated allowance (`OrbitError::InsufficientBudget`).
3. **Ledger Expiry (`expires_at`):** Automatically locks spending after a deadline (`OrbitError::PolicyExpired`).
4. **Instant Kill-Switch (`revoke_policy`):** Principal can revoke an agent policy in one transaction and immediately reclaim 100% of unspent escrowed XLM (`OrbitError::PolicyInactive`).

Every payment emits structured Soroban `#[contractevent]` logs and writes an immutable on-chain `Receipt` record.

---

## Architecture

```mermaid
flowchart LR
    P["Principal (Treasury)"] -->|"create_policy / top_up / revoke"| OM["OrbitMeter Soroban Contract<br/>(Native XLM SAC Escrow)"]
    A["AI Agent Wallet"] -->|"charge_agent(policy_id, merchant, amount, resource)"| OM
    OM -->|"Enforces max_per_call, budget_cap,<br/>expires_at, active + require_auth()"| M["x402 API Merchant"]
    OM -.->|"#[contractevent] + Persistent Receipts"| RPC["Stellar Testnet Soroban RPC"]
    RPC -->|"Read-Only simulateTransaction + getEvents"| UI["OrbitMeter Static Web Console<br/>(docs/ — GitHub Pages Ready)"]
```

---

## Live Stellar Testnet Deployment (Verified On-Chain)

| Field | Value |
|---|---|
| **Network** | Stellar Testnet (`Test SDF Network ; September 2015`) |
| **Contract ID** | [`CDY6NBDSDVRM37K3GWLEB5NTA67CYO3RA7AWEPGUV3XXO6XE5GWE5WEK`](https://stellar.expert/explorer/testnet/contract/CDY6NBDSDVRM37K3GWLEB5NTA67CYO3RA7AWEPGUV3XXO6XE5GWE5WEK) |
| **Stellar Lab** | [Inspect on Stellar Lab](https://lab.stellar.org/r/testnet/contract/CDY6NBDSDVRM37K3GWLEB5NTA67CYO3RA7AWEPGUV3XXO6XE5GWE5WEK) |
| **Native XLM SAC** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **WASM Hash** | `87ee0ab8160a5bf0e4d39a40f09a45f6cef4c58f740ac42ecbc70799a6bf34c4` (13,813 bytes optimized) |
| **Principal** | [`GCALXOIN4WU23YCIYJENLG2AE4CRNZG3QIMJTGRODFA7J5KU6JVFYISP`](https://stellar.expert/explorer/testnet/account/GCALXOIN4WU23YCIYJENLG2AE4CRNZG3QIMJTGRODFA7J5KU6JVFYISP) |
| **AI Agent** | [`GC6N75X2XDWDXJNJAYSPKO2F7COQYCXNYWZ65NU3RUQNGJEPHXGVS64B`](https://stellar.expert/explorer/testnet/account/GC6N75X2XDWDXJNJAYSPKO2F7COQYCXNYWZ65NU3RUQNGJEPHXGVS64B) |
| **x402 Merchant** | [`GBDXW4XLIMQRPGZMDBPQ2X22AG5HYBQD4PLQ2C3RBLRUUVLKJ3HR7KUK`](https://stellar.expert/explorer/testnet/account/GBDXW4XLIMQRPGZMDBPQ2X22AG5HYBQD4PLQ2C3RBLRUUVLKJ3HR7KUK) |

### Verified Testnet Transaction Hashes (9 Real Transactions)

| # | Action | On-Chain Effect | Stellar Expert Link |
|---|---|---|---|
| 1 | WASM Upload | Uploaded optimized `orbit_meter.wasm` | [`2114c63480…`](https://stellar.expert/explorer/testnet/tx/2114c6348025bc74d78c5eec43d3de9ceb03e0ec37aee72eb06e86deed9b7ef2) |
| 2 | Contract Deploy | Instantiated OrbitMeter contract | [`a2026fb23e…`](https://stellar.expert/explorer/testnet/tx/a2026fb23e2379c3e2783b7d7b4d299b149b02f115897334a9ecb556fae250c4) |
| 3 | `create_policy` (#1) | Escrowed 50 XLM (`x402_api`, 10 XLM max/call) | [`250c9af19b…`](https://stellar.expert/explorer/testnet/tx/250c9af19bdbf2a44fbf1c6461b3fbeb3f1fa34993669f7fe3cbced453cc638f) |
| 4 | `charge_agent` (#1) | Settled 3.50 XLM to Merchant (`oracle_px`) | [`e4c4ef4c71…`](https://stellar.expert/explorer/testnet/tx/e4c4ef4c718646af8dfc23f214297de2f36d89e28cbc5968765731b37fa3a761) |
| 5 | `charge_agent` (#2) | Settled 1.25 XLM to Merchant (`web_crawl`) | [`3c33bbaf7d…`](https://stellar.expert/explorer/testnet/tx/3c33bbaf7df61ec057e63522efab9827cb47ce61938fc187a0d0e37e0a1abfac) |
| 6 | `top_up_policy` (#1) | Added +10.00 XLM to Policy #1 (60 XLM total cap) | [`a32be81fc1…`](https://stellar.expert/explorer/testnet/tx/a32be81fc1e86254da2226c9e1356a2609680915200f49c97325aab1f9963194) |
| 7 | `create_policy` (#2) | Escrowed 15 XLM (`sandbox`, 5 XLM max/call) | [`696c76c98c…`](https://stellar.expert/explorer/testnet/tx/696c76c98c75bbea2bfffa4f071b04994399aef0e64f09197d5b5f4460025acf) |
| 8 | `charge_agent` (#3) | Settled 2.00 XLM to Merchant (`llm_infer`) | [`1dcd21690a…`](https://stellar.expert/explorer/testnet/tx/1dcd21690aaa84d3b2330b2c1e4de34363b14e5ac56543e061c10a4f34e0db76) |
| 9 | `revoke_policy` (#2) | Kill-switch triggered; refunded 13.00 XLM to Principal | [`8842974fb9…`](https://stellar.expert/explorer/testnet/tx/8842974fb9230f6f39f389e40bc52b1bb52c05da873372a2a0731638525be258) |

---

## Screenshots (Captured Against Live Stellar Testnet RPC)

### 1. Live On-Chain Agent Policies & x402 Guardrail Preflight Simulator
![Policies and Guardrail Simulator](docs/screenshots/01-policies-simulator.png)

### 2. Live On-Chain Receipts, Horizon Testnet Balances & Verified TX Log
![Receipts and Verified TXs](docs/screenshots/02-receipts-verified-txs.png)

### 3. Live Soroban Event Stream (`getEvents`)
![Soroban Event Stream](docs/screenshots/03-soroban-events.png)

---

## How to Run

No API keys, no paid services, and no backend server are required.

### 1. Run the Soroban Contract Unit Tests (8 tests)
```bash
cargo test
```

### 2. Build the Optimized WASM Binary
```bash
stellar contract build
```

### 3. Run the Live Stellar Testnet RPC & Horizon Verification Suite (5 checks)
```bash
npm install
npm run test:rpc
```

### 4. Start the Live Testnet Web Console Locally
```bash
npm run serve
# Open http://localhost:8080 in your browser
```

---

## Transparency: What Is Live vs. Optional
- **100% Live On-Chain:** The Soroban contract (`orbit_meter.wasm`), Native XLM SAC escrow transfers, policy guardrails, kill-switch refunds, `#[contractevent]` logs, and all 9 Testnet transactions above are real and live on Stellar Testnet.
- **100% Live RPC Reads:** The web console (`docs/`) queries `soroban-testnet.stellar.org` (`getLatestLedger`, `simulateTransaction`, `getEvents`) and `horizon-testnet.stellar.org` live on every load with zero mocked state.
- **Wallet / Preflight Mode:** The web console defaults to **Read-Only Live Inspector** mode so judges can inspect live on-chain state and run guardrail preflight checks with zero setup. Connecting Freighter / Varial Wallet is optional; write commands can also be executed directly via the generated `stellar contract invoke` CLI snippets.

---

## License
[MIT](LICENSE)
