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

  const LEDGER_TX = {
    6317154: "250c9af19bdbf2a44fbf1c6461b3fbeb3f1fa34993669f7fe3cbced453cc638f",
    6317155: "e4c4ef4c718646af8dfc23f214297de2f36d89e28cbc5968765731b37fa3a761",
    6317156: "3c33bbaf7df61ec057e63522efab9827cb47ce61938fc187a0d0e37e0a1abfac",
    6317157: "a32be81fc1e86254da2226c9e1356a2609680915200f49c97325aab1f9963194",
    6317158: "696c76c98c75bbea2bfffa4f071b04994399aef0e64f09197d5b5f4460025acf",
    6317159: "1dcd21690aaa84d3b2330b2c1e4de34363b14e5ac56543e061c10a4f34e0db76",
    6317160: "8842974fb9230f6f39f389e40bc52b1bb52c05da873372a2a0731638525be258",
  };

  // Verified OrbitMeter contract events emitted on 18 Dec 2026 (ledgers 6317154–6317160).
  // Soroban RPC getEvents only retains ~7 days, so these XDR records are the fallback
  // when the live window no longer contains the deployment events.
  const INDEXED_EVENT_SNAPSHOT = [
    { id: "027131969833865217-0001", ledger: 6317154, topicsXdr: ["AAAADwAAAA5wb2xpY3lfY3JlYXRlZAAA", "AAAABQAAAAAAAAAB"], bodyXdr: "AAAAEQAAAAEAAAAHAAAADwAAAAVhZ2VudAAAAAAAABIAAAAAAAAAALzf9vq47DulqQYk9TtF+J0MCu3Fs+62m40g0ySPPc1ZAAAADwAAAApidWRnZXRfY2FwAAAAAAAKAAAAAAAAAAAAAAAAHc1lAAAAAA8AAAAKZXhwaXJlc19hdAAAAAAABQAAAABrTOTOAAAADwAAAAVsYWJlbAAAAAAAAA8AAAAIeDQwMl9hcGkAAAAPAAAADG1heF9wZXJfY2FsbAAAAAoAAAAAAAAAAAAAAAAF9eEAAAAADwAAAAlwcmluY2lwYWwAAAAAAAASAAAAAAAAAACAu7kN5amt4EjCSNWbQCcFFuTbghiZmi4ZQfT1VPJqXAAAAA8AAAAFdG9rZW4AAAAAAAASAAAAAdeSi3LCcDzP6vfrn/TvTVBKVai5efybRQ6iyEK00c5h" },
    { id: "027131974128844801-0001", ledger: 6317155, topicsXdr: ["AAAADwAAAA1hZ2VudF9jaGFyZ2VkAAAA", "AAAABQAAAAAAAAAB"], bodyXdr: "AAAAEQAAAAEAAAAGAAAADwAAAAVhZ2VudAAAAAAAABIAAAAAAAAAALzf9vq47DulqQYk9TtF+J0MCu3Fs+62m40g0ySPPc1ZAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAACFg7AAAAADwAAAAhtZXJjaGFudAAAABIAAAAAAAAAAEd7cutDIRebLBhfDV9aAbp8BgPj1w0LcQrjSlVqTs8fAAAADwAAAApyZWNlaXB0X2lkAAAAAAAFAAAAAAAAAAEAAAAPAAAAEHJlbWFpbmluZ19idWRnZXQAAAAKAAAAAAAAAAAAAAAAG7dWQAAAAA8AAAAIcmVzb3VyY2UAAAAPAAAACW9yYWNsZV9weAAAAA==" },
    { id: "027131978423779329-0001", ledger: 6317156, topicsXdr: ["AAAADwAAAA1hZ2VudF9jaGFyZ2VkAAAA", "AAAABQAAAAAAAAAB"], bodyXdr: "AAAAEQAAAAEAAAAGAAAADwAAAAVhZ2VudAAAAAAAABIAAAAAAAAAALzf9vq47DulqQYk9TtF+J0MCu3Fs+62m40g0ySPPc1ZAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAAAvrwgAAAADwAAAAhtZXJjaGFudAAAABIAAAAAAAAAAEd7cutDIRebLBhfDV9aAbp8BgPj1w0LcQrjSlVqTs8fAAAADwAAAApyZWNlaXB0X2lkAAAAAAAFAAAAAAAAAAIAAAAPAAAAEHJlbWFpbmluZ19idWRnZXQAAAAKAAAAAAAAAAAAAAAAGviaIAAAAA8AAAAIcmVzb3VyY2UAAAAPAAAACXdlYl9jcmF3bAAAAA==" },
    { id: "027131982718750721-0001", ledger: 6317157, topicsXdr: ["AAAADwAAABBwb2xpY3lfdG9wcGVkX3Vw", "AAAABQAAAAAAAAAB"], bodyXdr: "AAAAEQAAAAEAAAADAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAAF9eEAAAAADwAAAA5uZXdfYnVkZ2V0X2NhcAAAAAAACgAAAAAAAAAAAAAAACPDRgAAAAAPAAAACXByaW5jaXBhbAAAAAAAABIAAAAAAAAAAIC7uQ3lqa3gSMJI1ZtAJwUW5NuCGJmaLhlB9PVU8mpc" },
    { id: "027131987013742593-0001", ledger: 6317158, topicsXdr: ["AAAADwAAAA5wb2xpY3lfY3JlYXRlZAAA", "AAAABQAAAAAAAAAC"], bodyXdr: "AAAAEQAAAAEAAAAHAAAADwAAAAVhZ2VudAAAAAAAABIAAAAAAAAAALzf9vq47DulqQYk9TtF+J0MCu3Fs+62m40g0ySPPc1ZAAAADwAAAApidWRnZXRfY2FwAAAAAAAKAAAAAAAAAAAAAAAACPDRgAAAAA8AAAAKZXhwaXJlc19hdAAAAAAABQAAAABrLpJOAAAADwAAAAVsYWJlbAAAAAAAAA8AAAAHc2FuZGJveAAAAAAPAAAADG1heF9wZXJfY2FsbAAAAAoAAAAAAAAAAAAAAAAC+vCAAAAADwAAAAlwcmluY2lwYWwAAAAAAAASAAAAAAAAAACAu7kN5amt4EjCSNWbQCcFFuTbghiZmi4ZQfT1VPJqXAAAAA8AAAAFdG9rZW4AAAAAAAASAAAAAdeSi3LCcDzP6vfrn/TvTVBKVai5efybRQ6iyEK00c5h" },
    { id: "027131991308726273-0001", ledger: 6317159, topicsXdr: ["AAAADwAAAA1hZ2VudF9jaGFyZ2VkAAAA", "AAAABQAAAAAAAAAC"], bodyXdr: "AAAAEQAAAAEAAAAGAAAADwAAAAVhZ2VudAAAAAAAABIAAAAAAAAAALzf9vq47DulqQYk9TtF+J0MCu3Fs+62m40g0ySPPc1ZAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAABMS0AAAAADwAAAAhtZXJjaGFudAAAABIAAAAAAAAAAEd7cutDIRebLBhfDV9aAbp8BgPj1w0LcQrjSlVqTs8fAAAADwAAAApyZWNlaXB0X2lkAAAAAAAFAAAAAAAAAAMAAAAPAAAAEHJlbWFpbmluZ19idWRnZXQAAAAKAAAAAAAAAAAAAAAAB7+kgAAAAA8AAAAIcmVzb3VyY2UAAAAPAAAACWxsbV9pbmZlcgAAAA==" },
    { id: "027131995603701761-0001", ledger: 6317160, topicsXdr: ["AAAADwAAAA5wb2xpY3lfcmV2b2tlZAAA", "AAAABQAAAAAAAAAC"], bodyXdr: "AAAAEQAAAAEAAAADAAAADwAAAAVhZ2VudAAAAAAAABIAAAAAAAAAALzf9vq47DulqQYk9TtF+J0MCu3Fs+62m40g0ySPPc1ZAAAADwAAAAlwcmluY2lwYWwAAAAAAAASAAAAAAAAAACAu7kN5amt4EjCSNWbQCcFFuTbghiZmi4ZQfT1VPJqXAAAAA8AAAAGcmVmdW5kAAAAAAAKAAAAAAAAAAAAAAAAB7+kgA==" },
  ];

  function setEventsNote(text) {
    const note = $("events-note");
    if (!note) return;
    if (!text) {
      note.classList.add("hidden");
      note.textContent = "";
      return;
    }
    note.classList.remove("hidden");
    note.textContent = text;
  }

  function decodeIndexedRecord(rec) {
    const topics = (rec.topicsXdr || []).map((x) => StellarSdk.xdr.ScVal.fromXDR(x, "base64"));
    const value = StellarSdk.xdr.ScVal.fromXDR(rec.bodyXdr, "base64");
    const ledger = rec.ledger || Number(BigInt(String(rec.id).split("-")[0]) >> 32n);
    return { topic: topics, value, ledger, txHash: LEDGER_TX[ledger] || "" };
  }

  async function fetchRpcEvents(contractId) {
    let oldest = 1;
    try {
      const health = await rpc.getHealth();
      if (health && health.oldestLedger) oldest = Number(health.oldestLedger);
    } catch (_) { /* health is optional; fall through to a bounded start ledger */ }

    const collected = [];
    let cursor = null;
    let startLedger = Math.max(1, oldest);
    for (let page = 0; page < 6; page++) {
      let evRes;
      try {
        evRes = cursor
          ? await rpc.getEvents({ cursor, filters: [{ type: "contract", contractIds: [contractId] }], limit: 100 })
          : await rpc.getEvents({ startLedger, filters: [{ type: "contract", contractIds: [contractId] }], limit: 100 });
      } catch (err) {
        const msg = String((err && err.message) || err);
        const range = msg.match(/ledger range:\s*(\d+)\s*-\s*(\d+)/i);
        if (!cursor && range) {
          startLedger = Number(range[1]);
          evRes = await rpc.getEvents({
            startLedger,
            filters: [{ type: "contract", contractIds: [contractId] }],
            limit: 100,
          });
        } else {
          throw err;
        }
      }
      const batch = evRes.events || [];
      collected.push(...batch);
      if (batch.length < 100 || !evRes.cursor) break;
      cursor = evRes.cursor;
    }
    return collected;
  }

  async function fetchIndexedEvents(contractId) {
    if (contractId !== DEFAULT_CONTRACT_ID) return { events: [], source: "none" };
    try {
      const url = "https://api.stellar.expert/explorer/testnet/contract/" + contractId + "/events?order=asc&limit=50";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Stellar Expert events HTTP " + res.status);
      const data = await res.json();
      const records = (data && data._embedded && data._embedded.records) || [];
      const events = records
        .filter((rec) => !rec.contract || rec.contract === contractId)
        .map(decodeIndexedRecord);
      if (events.length) return { events, source: "expert" };
    } catch (_) { /* use the bundled verified snapshot */ }
    return { events: INDEXED_EVENT_SNAPSHOT.map(decodeIndexedRecord), source: "snapshot" };
  }

  function renderEvents(events) {
    $("event-count").textContent = String(events.length);
    const list = $("events-list");
    if (!events.length) {
      list.innerHTML = '<div class="card muted">No Soroban events are available for this contract in the RPC retention window (~7 days).</div>';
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

      // Fetch live Soroban events across the RPC retention window (~7 days).
      // If the Dec 18 deployment events have aged out, show the verified indexed events.
      try {
        const liveEvents = await fetchRpcEvents(state.contractId);
        if (liveEvents.length) {
          state.events = liveEvents;
          setEventsNote("");
        } else {
          const indexed = await fetchIndexedEvents(state.contractId);
          state.events = indexed.events;
          if (indexed.events.length) {
            const via = indexed.source === "expert"
              ? "the Stellar Expert index of those Testnet transactions"
              : "the verified event snapshot recorded from those transactions";
            setEventsNote("Soroban RPC keeps about 7 days of event history. These OrbitMeter events were emitted on 18 Dec 2026 and are outside that window, so this tab shows the same verified contract events from " + via + ".");
          } else {
            setEventsNote("Soroban RPC keeps about 7 days of event history, and no events for this contract are inside that window.");
          }
        }
        renderEvents(state.events);
      } catch (eventErr) {
        const indexed = await fetchIndexedEvents(state.contractId);
        state.events = indexed.events;
        renderEvents(state.events);
        if (indexed.events.length) {
          setEventsNote("Live Soroban RPC getEvents was unavailable, so this tab shows the verified indexed OrbitMeter events instead.");
        } else {
          setEventsNote("Unable to load Soroban events: " + (eventErr && eventErr.message ? eventErr.message : String(eventErr)));
        }
      }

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
