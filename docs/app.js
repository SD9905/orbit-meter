(() => {
  "use strict";

  const RPC_URL = "https://soroban-testnet.stellar.org";
  const HORIZON_URL = "https://horizon-testnet.stellar.org";
  const DEFAULT_CONTRACT_ID = "CDY6NBDSDVRM37K3GWLEB5NTA67CYO3RA7AWEPGUV3XXO6XE5GWE5WEK";
  const DEMO_ACCOUNTS = [
    { role: "Principal (Treasury)", address: "GCALXOIN4WU23YCIYJENLG2AE4CRNZG3QIMJTGRODFA7J5KU6JVFYISP" },
    { role: "AI Agent Wallet", address: "GC6N75X2XDWDXJNJAYSPKO2F7COQYCXNYWZ65NU3RUQNGJEPHXGVS64B" },
    { role: "x402 API Merchant", address: "GBDXW4XLIMQRPGZMDBPQ2X22AG5HYBQD4PLQ2C3RBLRUUVLKJ3HR7KUK" },
  ];

  const VERIFIED_TXS = [
    { action: "WASM Upload", detail: "orbit_meter.wasm (13.8 KB optimized)", hash: "2114c6348025bc74d78c5eec43d3de9ceb03e0ec37aee72eb06e86deed9b7ef2" },
    { action: "Contract Deploy", detail: "Deployed OrbitMeter on Testnet", hash: "a2026fb23e2379c3e2783b7d7b4d299b149b02f115897334a9ecb556fae250c4" },
    { action: "create_policy #1", detail: "x402_api • 50 XLM cap • 10 XLM max/call", hash: "250c9af19bdbf2a44fbf1c6461b3fbeb3f1fa34993669f7fe3cbced453cc638f" },
    { action: "charge_agent #1", detail: "3.50 XLM -> Merchant (oracle_px)", hash: "e4c4ef4c718646af8dfc23f214297de2f36d89e28cbc5968765731b37fa3a761" },
    { action: "charge_agent #2", detail: "1.25 XLM -> Merchant (web_crawl)", hash: "3c33bbaf7df61ec057e63522efab9827cb47ce61938fc187a0d0e37e0a1abfac" },
    { action: "top_up_policy #1", detail: "+10.00 XLM added to Policy #1 (60 XLM cap)", hash: "a32be81fc1e86254da2226c9e1356a2609680915200f49c97325aab1f9963194" },
    { action: "create_policy #2", detail: "sandbox • 15 XLM cap • 5 XLM max/call", hash: "696c76c98c75bbea2bfffa4f071b04994399aef0e64f09197d5b5f4460025acf" },
    { action: "charge_agent #3", detail: "2.00 XLM -> Merchant (llm_infer)", hash: "1dcd21690aaa84d3b2330b2c1e4de34363b14e5ac56543e061c10a4f34e0db76" },
    { action: "revoke_policy #2", detail: "Kill-switch triggered • 13.00 XLM refunded", hash: "8842974fb9230f6f39f389e40bc52b1bb52c05da873372a2a0731638525be258" },
  ];

  const state = {
    contractId: DEFAULT_CONTRACT_ID,
    policies: [],
    receipts: [],
    events: [],
    walletAddress: null,
    latestLedger: 0,
  };

  const rpc = new StellarSdk.rpc.Server(RPC_URL);
  const horizon = new StellarSdk.Horizon.Server(HORIZON_URL);

  const $ = (id) => document.getElementById(id);
  const stroopsToXlm = (v) => (Number(v) / 1e7).toFixed(2);
  const shortAddr = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a || "—");
  const fmtTime = (ts) => new Date(Number(ts) * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  async function simulateRead(contractId, method, ...args) {
    const sourceAddr = state.walletAddress || DEMO_ACCOUNTS[0].address;
    const sourceAccount = await rpc.getAccount(sourceAddr);
    const contract = new StellarSdk.Contract(contractId);
    const tx = new StellarSdk.TransactionBuilder(sourceAccount, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: StellarSdk.Networks.TESTNET,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await rpc.simulateTransaction(tx);
    if (StellarSdk.rpc.Api.isSimulationError(sim)) {
      throw new Error(sim.error || `Simulation failed for ${method}`);
    }
    return StellarSdk.scValToNative(sim.result.retval);
  }

  function setRpcPill(kind, text) {
    const pill = $("rpc-pill");
    pill.className = `pill pill-${kind}`;
    $("rpc-status-text").textContent = text;
  }

  function renderVerifiedTxs() {
    $("verified-txs-tbody").innerHTML = VERIFIED_TXS.map((tx) => `
      <tr>
        <td><strong class="mono">${escapeHtml(tx.action)}</strong></td>
        <td>${escapeHtml(tx.detail)}</td>
        <td><a class="mono" href="https://stellar.expert/explorer/testnet/tx/${tx.hash}" target="_blank" rel="noopener">${tx.hash.slice(0, 10)}… ↗</a></td>
      </tr>
    `).join("");
  }

  function renderPolicies(policies) {
    const container = $("policies-list");
    const select = $("sim-policy");
    if (!policies.length) {
      container.innerHTML = '<div class="card muted">No policies found on this contract yet.</div>';
      select.innerHTML = "";
      return;
    }

    container.innerHTML = policies.map((p) => {
      const cap = Number(p.budget_cap);
      const spent = Number(p.spent);
      const rem = p.active ? Math.max(0, cap - spent) : 0;
      const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
      return `
        <article class="card policy-card">
          <div class="policy-top">
            <div class="policy-title">
              <span class="policy-id">POLICY #${p.policy_id}</span>
              <span class="policy-label">${escapeHtml(p.label)}</span>
            </div>
            <span class="status-badge ${p.active ? "status-active" : "status-revoked"}">
              ${p.active ? "Active Guardrail" : "Revoked / Refunded"}
            </span>
          </div>
          <div class="progress-wrap">
            <div class="progress-meta">
              <span>Spent: <strong class="mono">${stroopsToXlm(spent)} XLM</strong> / <span class="mono">${stroopsToXlm(cap)} XLM</span></span>
              <span>Remaining: <strong class="mono ${p.active ? "accent-green" : "muted"}">${stroopsToXlm(rem)} XLM</strong></span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill ${p.active ? "" : "revoked"}" style="width: ${pct.toFixed(1)}%"></div>
            </div>
          </div>
          <div class="meta-grid">
            <div class="meta-item">
              <span class="k">Per-Call Cap</span>
              <span class="v mono">${stroopsToXlm(p.max_per_call)} XLM</span>
            </div>
            <div class="meta-item">
              <span class="k">Paid Calls Executed</span>
              <span class="v mono">${p.call_count} calls</span>
            </div>
            <div class="meta-item">
              <span class="k">AI Agent Wallet</span>
              <span class="v mono"><a href="https://stellar.expert/explorer/testnet/account/${p.agent}" target="_blank" rel="noopener">${shortAddr(p.agent)} ↗</a></span>
            </div>
            <div class="meta-item">
              <span class="k">Expires At</span>
              <span class="v">${fmtTime(p.expires_at)}</span>
            </div>
          </div>
        </article>
      `;
    }).join("");

    select.innerHTML = policies.map((p) => {
      const status = p.active ? "ACTIVE" : "REVOKED";
      return `<option value="${p.policy_id}">Policy #${p.policy_id} (${escapeHtml(p.label)}) — ${status} • Cap ${stroopsToXlm(p.max_per_call)} XLM/call</option>`;
    }).join("");

    updateCliPreview();
  }

  function renderReceipts(receipts) {
    const tbody = $("receipts-tbody");
    if (!receipts.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted">No receipts recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = receipts.map((r) => `
      <tr>
        <td class="mono">#${r.receipt_id}</td>
        <td class="mono">Policy #${r.policy_id}</td>
        <td><span class="policy-label">${escapeHtml(r.resource)}</span></td>
        <td class="mono accent-green"><strong>${stroopsToXlm(r.amount)} XLM</strong></td>
        <td class="mono"><a href="https://stellar.expert/explorer/testnet/account/${r.agent}" target="_blank" rel="noopener">${shortAddr(r.agent)}</a></td>
        <td class="mono"><a href="https://stellar.expert/explorer/testnet/account/${r.merchant}" target="_blank" rel="noopener">${shortAddr(r.merchant)}</a></td>
        <td>${fmtTime(r.timestamp)}</td>
      </tr>
    `).join("");
  }

  function safeJson(obj) {
    return JSON.stringify(obj, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
  }

  function renderEvents(events) {
    $("event-count").textContent = String(events.length);
    const list = $("events-list");
    if (!events.length) {
      list.innerHTML = '<div class="card muted">No recent Soroban events in the last 2,000 ledgers.</div>';
      return;
    }
    list.innerHTML = events.slice().reverse().map((ev) => {
      const topics = (ev.topic || []).map((t) => {
        try { return StellarSdk.scValToNative(t); } catch { return String(t); }
      });
      let valDecoded = null;
      try { valDecoded = StellarSdk.scValToNative(ev.value); } catch { valDecoded = String(ev.value); }
      const txHash = ev.txHash || "";
      return `
        <article class="card event-card">
          <div class="event-head">
            <div>
              <span class="event-topic">${escapeHtml(topics.join(" : "))}</span>
              <span class="hint mono" style="margin-left:8px;">Ledger #${ev.ledger}</span>
            </div>
            ${txHash ? `<a class="ext-link mono" href="https://stellar.expert/explorer/testnet/tx/${txHash}" target="_blank" rel="noopener">TX ${txHash.slice(0, 10)}… ↗</a>` : ""}
          </div>
          <pre class="event-json">${escapeHtml(safeJson(valDecoded))}</pre>
        </article>
      `;
    }).join("");
  }

  async function loadBalances() {
    const list = $("balances-list");
    try {
      const results = await Promise.all(
        DEMO_ACCOUNTS.map(async (acc) => {
          const data = await horizon.loadAccount(acc.address);
          const native = data.balances.find((b) => b.asset_type === "native");
          return { ...acc, xlm: Number(native ? native.balance : 0).toFixed(2) };
        })
      );
      list.innerHTML = results.map((r) => `
        <div class="card balance-card">
          <div>
            <div class="balance-role">${escapeHtml(r.role)}</div>
            <div class="balance-addr"><a href="https://stellar.expert/explorer/testnet/account/${r.address}" target="_blank" rel="noopener">${shortAddr(r.address)} ↗</a></div>
          </div>
          <div class="balance-xlm">${r.xlm} XLM</div>
        </div>
      `).join("");
    } catch (err) {
      list.innerHTML = `<div class="card muted">Unable to load Horizon balances: ${escapeHtml(err.message)}</div>`;
    }
  }

  function updateCliPreview() {
    const policyId = $("sim-policy").value || "1";
    const amountStroops = Math.round(Number($("sim-amount").value || 0) * 1e7);
    const resource = ($("sim-resource").value || "price_feed").replace(/[^a-zA-Z0-9_]/g, "");
    const merchant = $("sim-merchant").value.trim() || DEMO_ACCOUNTS[2].address;
    $("sim-cli").textContent = `stellar contract invoke \
  --id ${state.contractId} \
  --source orbit_agent --network testnet -- \
  charge_agent --policy_id ${policyId} \
  --merchant ${merchant} \
  --amount ${amountStroops} --resource ${resource}`;
  }

  function runGuardrailSimulation(e) {
    if (e) e.preventDefault();
    const policyId = Number($("sim-policy").value);
    const amountXlm = Number($("sim-amount").value);
    const amountStroops = Math.round(amountXlm * 1e7);
    const resource = $("sim-resource").value.trim() || "api_call";
    const policy = state.policies.find((p) => Number(p.policy_id) === policyId);
    const box = $("sim-result");
    box.classList.remove("hidden", "ok", "fail");

    if (!policy) {
      box.classList.add("fail");
      box.innerHTML = "<strong>Error: PolicyNotFound (#4)</strong>Select a live on-chain policy first.";
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const remaining = Number(policy.budget_cap) - Number(policy.spent);

    if (!policy.active) {
      box.classList.add("fail");
      box.innerHTML = `<strong>BLOCKED BY CONTRACT — OrbitError::PolicyInactive (#5)</strong>Policy #${policy.policy_id} (${escapeHtml(policy.label)}) was revoked by the principal's kill-switch. Zero funds can leave the vault.`;
    } else if (nowSec > Number(policy.expires_at)) {
      box.classList.add("fail");
      box.innerHTML = `<strong>BLOCKED BY CONTRACT — OrbitError::PolicyExpired (#6)</strong>Policy #${policy.policy_id} expired at ${fmtTime(policy.expires_at)}.`;
    } else if (amountStroops <= 0) {
      box.classList.add("fail");
      box.innerHTML = "<strong>BLOCKED BY CONTRACT — OrbitError::InvalidAmount (#1)</strong>Charge amount must be positive.";
    } else if (amountStroops > Number(policy.max_per_call)) {
      box.classList.add("fail");
      box.innerHTML = `<strong>BLOCKED BY CONTRACT — OrbitError::ExceedsPerCallCap (#7)</strong>Requested <code>${amountXlm.toFixed(2)} XLM</code> exceeds per-call guardrail of <code>${stroopsToXlm(policy.max_per_call)} XLM</code> on Policy #${policy.policy_id}.`;
    } else if (amountStroops > remaining) {
      box.classList.add("fail");
      box.innerHTML = `<strong>BLOCKED BY CONTRACT — OrbitError::InsufficientBudget (#8)</strong>Requested <code>${amountXlm.toFixed(2)} XLM</code> exceeds remaining escrowed balance of <code>${stroopsToXlm(remaining)} XLM</code>.`;
    } else {
      const afterRem = remaining - amountStroops;
      box.classList.add("ok");
      box.innerHTML = `<strong>APPROVED BY GUARDRAILS — Ready for On-Chain Settlement</strong>Charge of <code>${amountXlm.toFixed(2)} XLM</code> for <code>${escapeHtml(resource)}</code> passes all checks on Policy #${policy.policy_id}. Post-call remaining escrow: <code>${stroopsToXlm(afterRem)} XLM</code>.`;
    }
    updateCliPreview();
  }

  async function loadContractState(contractId) {
    state.contractId = contractId.trim();
    $("link-expert").href = `https://stellar.expert/explorer/testnet/contract/${state.contractId}`;
    $("link-lab").href = `https://lab.stellar.org/r/testnet/contract/${state.contractId}`;
    setRpcPill("loading", "Querying Stellar Testnet RPC…");

    try {
      const [latest, stats, policies, receipts] = await Promise.all([
        rpc.getLatestLedger(),
        simulateRead(state.contractId, "get_stats"),
        simulateRead(
          state.contractId,
          "list_policies",
          StellarSdk.nativeToScVal(1n, { type: "u64" }),
          StellarSdk.nativeToScVal(50, { type: "u32" })
        ),
        simulateRead(
          state.contractId,
          "list_receipts",
          StellarSdk.nativeToScVal(1n, { type: "u64" }),
          StellarSdk.nativeToScVal(50, { type: "u32" })
        ),
      ]);

      state.latestLedger = latest.sequence;
      state.policies = policies || [];
      state.receipts = receipts || [];

      $("kpi-locked").textContent = `${stroopsToXlm(stats.total_locked)} XLM`;
      $("kpi-settled").textContent = `${stroopsToXlm(stats.total_settled)} XLM`;
      $("kpi-policies").textContent = `${stats.active_policies} / ${stats.policy_count}`;
      $("kpi-policies-sub").textContent = `${stats.active_policies} active, ${Number(stats.policy_count) - Number(stats.active_policies)} revoked`;
      $("kpi-receipts").textContent = String(stats.receipt_count);
      $("kpi-ledger").textContent = `#${latest.sequence.toLocaleString()}`;

      renderPolicies(state.policies);
      renderReceipts(state.receipts);

      // Fetch live Soroban events
      const startLedger = Math.max(1, latest.sequence - 2000);
      const evRes = await rpc.getEvents({
        startLedger,
        filters: [{ type: "contract", contractIds: [state.contractId] }],
        limit: 25,
      });
      state.events = evRes.events || [];
      renderEvents(state.events);

      setRpcPill("live", `Testnet Live • Ledger #${latest.sequence.toLocaleString()}`);
      runGuardrailSimulation();
    } catch (err) {
      setRpcPill("error", "RPC Error — Check Contract ID");
      $("policies-list").innerHTML = `<div class="card muted">Error querying contract: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function connectWallet() {
    if (window.freighterApi && typeof window.freighterApi.requestAccess === "function") {
      try {
        const res = await window.freighterApi.requestAccess();
        const addr = typeof res === "string" ? res : res.address;
        if (addr) {
          state.walletAddress = addr;
          $("btn-wallet").textContent = `Wallet: ${shortAddr(addr)}`;
          $("mode-badge").textContent = "Freighter / Varial Connected (Testnet)";
          return;
        }
      } catch (err) {
        alert("Wallet connection cancelled: " + err.message);
      }
    } else {
      $("mode-badge").textContent = "Read-Only Mode (Freighter extension not detected)";
      $("btn-wallet").textContent = "Read-Only Demo Mode Active";
    }
  }

  // Tabs
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => { t.classList.remove("active"); t.setAttribute("aria-selected", "false"); });
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      $(`panel-${btn.dataset.tab}`).classList.add("active");
    });
  });

  // Quick Scenario Chips
  document.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const p = chip.dataset.preset;
      if (p === "valid") {
        $("sim-policy").value = "1";
        $("sim-amount").value = "2.50";
        $("sim-resource").value = "price_feed";
      } else if (p === "overcap") {
        $("sim-policy").value = "1";
        $("sim-amount").value = "15.00";
        $("sim-resource").value = "runaway_ai";
      } else if (p === "revoked") {
        $("sim-policy").value = "2";
        $("sim-amount").value = "1.00";
        $("sim-resource").value = "blocked_op";
      }
      runGuardrailSimulation();
    });
  });

  $("sim-form").addEventListener("submit", runGuardrailSimulation);
  ["sim-policy", "sim-amount", "sim-resource", "sim-merchant"].forEach((id) => {
    $(id).addEventListener("input", updateCliPreview);
    $(id).addEventListener("change", updateCliPreview);
  });

  $("btn-copy-cli").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("sim-cli").textContent);
      $("btn-copy-cli").textContent = "Copied!";
      setTimeout(() => { $("btn-copy-cli").textContent = "Copy"; }, 1400);
    } catch { /* ignore */ }
  });

  $("btn-refresh").addEventListener("click", () => {
    loadContractState($("contract-input").value);
    loadBalances();
  });
  $("btn-load-contract").addEventListener("click", () => loadContractState($("contract-input").value));
  $("btn-wallet").addEventListener("click", connectWallet);

  // Boot
  renderVerifiedTxs();
  loadContractState(DEFAULT_CONTRACT_ID);
  loadBalances();
})();
