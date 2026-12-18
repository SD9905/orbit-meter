#!/usr/bin/env node
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const CONTRACT_ID = "CDY6NBDSDVRM37K3GWLEB5NTA67CYO3RA7AWEPGUV3XXO6XE5GWE5WEK";
const PRINCIPAL = "GCALXOIN4WU23YCIYJENLG2AE4CRNZG3QIMJTGRODFA7J5KU6JVFYISP";
const AGENT = "GC6N75X2XDWDXJNJAYSPKO2F7COQYCXNYWZ65NU3RUQNGJEPHXGVS64B";
const MERCHANT = "GBDXW4XLIMQRPGZMDBPQ2X22AG5HYBQD4PLQ2C3RBLRUUVLKJ3HR7KUK";

const rpc = new StellarSdk.rpc.Server(RPC_URL);
const horizon = new StellarSdk.Horizon.Server(HORIZON_URL);
const contract = new StellarSdk.Contract(CONTRACT_ID);

async function simulateRead(method, ...args) {
  const sourceAccount = await rpc.getAccount(PRINCIPAL);
  const tx = new StellarSdk.TransactionBuilder(sourceAccount, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: StellarSdk.Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await rpc.simulateTransaction(tx);
  if (StellarSdk.rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed for ${method}: ${sim.error}`);
  }
  return StellarSdk.scValToNative(sim.result.retval);
}

async function main() {
  console.log("Verifying live OrbitMeter contract on Stellar Testnet:", CONTRACT_ID);

  // 1. Verify get_stats
  const stats = await simulateRead("get_stats");
  console.log("  [OK] get_stats:", {
    policy_count: Number(stats.policy_count),
    receipt_count: Number(stats.receipt_count),
    active_policies: Number(stats.active_policies),
    total_locked_xlm: Number(stats.total_locked) / 1e7,
    total_settled_xlm: Number(stats.total_settled) / 1e7,
  });
  assert.ok(Number(stats.policy_count) >= 2, "Expected at least 2 policies");
  assert.ok(Number(stats.receipt_count) >= 3, "Expected at least 3 receipts");
  assert.ok(Number(stats.active_policies) >= 1, "Expected at least 1 active policy");
  assert.ok(BigInt(stats.total_settled) >= 67500000n, "Expected at least 6.75 XLM settled");

  // 2. Verify list_policies
  const policies = await simulateRead(
    "list_policies",
    StellarSdk.nativeToScVal(1n, { type: "u64" }),
    StellarSdk.nativeToScVal(10, { type: "u32" })
  );
  assert.ok(policies.length >= 2, "Expected >= 2 policies");
  assert.equal(policies[0].label, "x402_api");
  assert.equal(policies[0].active, true);
  assert.equal(policies[1].label, "sandbox");
  assert.equal(policies[1].active, false);
  console.log(`  [OK] list_policies: ${policies.length} policies verified (Policy #1 active, Policy #2 revoked)`);

  // 3. Verify list_receipts
  const receipts = await simulateRead(
    "list_receipts",
    StellarSdk.nativeToScVal(1n, { type: "u64" }),
    StellarSdk.nativeToScVal(10, { type: "u32" })
  );
  assert.ok(receipts.length >= 3, "Expected >= 3 receipts");
  assert.equal(receipts[0].resource, "oracle_px");
  assert.equal(receipts[1].resource, "web_crawl");
  assert.equal(receipts[2].resource, "llm_infer");
  console.log(`  [OK] list_receipts: ${receipts.length} x402 payment receipts verified`);

  // 4. Verify Horizon Testnet accounts
  const [pAcc, aAcc, mAcc] = await Promise.all([
    horizon.loadAccount(PRINCIPAL),
    horizon.loadAccount(AGENT),
    horizon.loadAccount(MERCHANT),
  ]);
  const xlm = (acc) => Number(acc.balances.find((b) => b.asset_type === "native")?.balance || 0);
  console.log(`  [OK] Horizon Testnet balances: Principal=${xlm(pAcc).toFixed(2)} XLM, Agent=${xlm(aAcc).toFixed(2)} XLM, Merchant=${xlm(mAcc).toFixed(2)} XLM`);
  assert.ok(xlm(mAcc) > 10000, "Merchant should have > 10,000 XLM (Friendbot + 6.75 XLM settled)");

  // 5. Verify Soroban RPC getEvents
  const latestLedger = await rpc.getLatestLedger();
  const startLedger = Math.max(1, latestLedger.sequence - 2000);
  const eventsRes = await rpc.getEvents({
    startLedger,
    filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
    limit: 20,
  });
  console.log(`  [OK] getEvents: ${eventsRes.events.length} live Soroban events fetched from Testnet RPC`);
  assert.ok(eventsRes.events.length >= 5, "Expected >= 5 live contract events");

  console.log("\nALL 5 LIVE STELLAR TESTNET RPC & HORIZON CHECKS PASSED!");
}

main().catch((err) => {
  console.error("TESTNET VERIFICATION FAILED:", err);
  process.exit(1);
});
