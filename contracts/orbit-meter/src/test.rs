#![cfg(test)]

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events, Ledger},
    token, Env,
};

fn setup_env() -> (Env, Address, Address, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_766_000_000;
    });

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let stellar_asset = token::StellarAssetClient::new(&env, &token_id);

    let principal = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);

    // Mint 100 XLM (1,000,000,000 stroops) to principal
    stellar_asset.mint(&principal, &1_000_000_000);

    let contract_id = env.register(OrbitMeterContract, ());
    (env, contract_id, token_id, principal, agent, merchant)
}

#[test]
fn test_create_charge_topup_and_revoke_lifecycle() {
    let (env, contract_id, token_id, principal, agent, merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);
    let tok = token::Client::new(&env, &token_id);

    let expires = 1_766_000_000 + 86_400;
    let policy_id = client.create_policy(
        &principal,
        &agent,
        &token_id,
        &100_000_000, // 10 XLM budget
        &25_000_000,  // 2.5 XLM max per call
        &expires,
        &symbol_short!("x402_api"),
    );
    assert_eq!(policy_id, 1);
    assert!(!env.events().all().events().is_empty());
    assert_eq!(tok.balance(&principal), 900_000_000);
    assert_eq!(tok.balance(&contract_id), 100_000_000);
    assert_eq!(client.remaining_budget(&policy_id), 100_000_000);

    // Agent executes two x402 micro-payments
    let r1 = client.charge_agent(&policy_id, &merchant, &20_000_000, &symbol_short!("oracle"));
    assert!(!env.events().all().events().is_empty());
    let r2 = client.charge_agent(&policy_id, &merchant, &15_000_000, &symbol_short!("crawl"));
    assert_eq!(r1, 1);
    assert_eq!(r2, 2);
    assert_eq!(tok.balance(&merchant), 35_000_000);
    assert_eq!(client.remaining_budget(&policy_id), 65_000_000);

    let receipt = client.get_receipt(&r2);
    assert_eq!(receipt.amount, 15_000_000);
    assert_eq!(receipt.resource, symbol_short!("crawl"));

    // Principal tops up by 5 XLM
    let after_topup = client.top_up_policy(&policy_id, &50_000_000);
    assert!(!env.events().all().events().is_empty());
    assert_eq!(after_topup, 115_000_000);
    assert_eq!(tok.balance(&principal), 850_000_000);

    // Principal triggers kill-switch revoke and receives full unspent refund (11.5 XLM)
    let refunded = client.revoke_policy(&policy_id);
    assert!(!env.events().all().events().is_empty());
    assert_eq!(refunded, 115_000_000);
    assert_eq!(tok.balance(&principal), 965_000_000);
    assert_eq!(tok.balance(&contract_id), 0);
    assert_eq!(client.remaining_budget(&policy_id), 0);

    let stats = client.get_stats();
    assert_eq!(stats.policy_count, 1);
    assert_eq!(stats.receipt_count, 2);
    assert_eq!(stats.active_policies, 0);
    assert_eq!(stats.total_locked, 0);
    assert_eq!(stats.total_settled, 35_000_000);
}

#[test]
fn test_enforces_per_call_cap() {
    let (env, contract_id, token_id, principal, agent, merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);

    let policy_id = client.create_policy(
        &principal,
        &agent,
        &token_id,
        &100_000_000,
        &10_000_000,
        &(1_766_000_000 + 3600),
        &symbol_short!("strict"),
    );

    let res = client.try_charge_agent(&policy_id, &merchant, &10_000_001, &symbol_short!("overcap"));
    assert_eq!(res, Err(Ok(OrbitError::ExceedsPerCallCap)));
}

#[test]
fn test_enforces_total_budget_cap() {
    let (env, contract_id, token_id, principal, agent, merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);

    let policy_id = client.create_policy(
        &principal,
        &agent,
        &token_id,
        &30_000_000,
        &20_000_000,
        &(1_766_000_000 + 3600),
        &symbol_short!("capped"),
    );

    client.charge_agent(&policy_id, &merchant, &20_000_000, &symbol_short!("call1"));
    let res = client.try_charge_agent(&policy_id, &merchant, &15_000_000, &symbol_short!("call2"));
    assert_eq!(res, Err(Ok(OrbitError::InsufficientBudget)));
}

#[test]
fn test_enforces_expiry_timestamp() {
    let (env, contract_id, token_id, principal, agent, merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);

    let policy_id = client.create_policy(
        &principal,
        &agent,
        &token_id,
        &50_000_000,
        &10_000_000,
        &(1_766_000_000 + 60),
        &symbol_short!("short"),
    );

    env.ledger().with_mut(|li| {
        li.timestamp = 1_766_000_061;
    });

    assert_eq!(client.remaining_budget(&policy_id), 0);
    let res = client.try_charge_agent(&policy_id, &merchant, &5_000_000, &symbol_short!("late"));
    assert_eq!(res, Err(Ok(OrbitError::PolicyExpired)));
}

#[test]
fn test_blocks_charge_after_revoke() {
    let (env, contract_id, token_id, principal, agent, merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);

    let policy_id = client.create_policy(
        &principal,
        &agent,
        &token_id,
        &50_000_000,
        &10_000_000,
        &(1_766_000_000 + 3600),
        &symbol_short!("killsw"),
    );

    client.revoke_policy(&policy_id);
    let res = client.try_charge_agent(&policy_id, &merchant, &1_000_000, &symbol_short!("denied"));
    assert_eq!(res, Err(Ok(OrbitError::PolicyInactive)));

    let res2 = client.try_revoke_policy(&policy_id);
    assert_eq!(res2, Err(Ok(OrbitError::PolicyInactive)));
}

#[test]
fn test_validates_invalid_policy_inputs() {
    let (env, contract_id, token_id, principal, agent, _merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);

    assert_eq!(
        client.try_create_policy(
            &principal,
            &agent,
            &token_id,
            &0,
            &10,
            &(1_766_000_000 + 100),
            &symbol_short!("bad")
        ),
        Err(Ok(OrbitError::InvalidAmount))
    );

    assert_eq!(
        client.try_create_policy(
            &principal,
            &agent,
            &token_id,
            &100,
            &200,
            &(1_766_000_000 + 100),
            &symbol_short!("bad")
        ),
        Err(Ok(OrbitError::InvalidPerCallCap))
    );

    assert_eq!(
        client.try_create_policy(
            &principal,
            &agent,
            &token_id,
            &100,
            &50,
            &1_766_000_000,
            &symbol_short!("bad")
        ),
        Err(Ok(OrbitError::InvalidExpiry))
    );
}

#[test]
fn test_not_found_errors() {
    let (env, contract_id, _token_id, _principal, _agent, _merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);

    assert_eq!(client.try_get_policy(&999), Err(Ok(OrbitError::PolicyNotFound)));
    assert_eq!(client.try_get_receipt(&999), Err(Ok(OrbitError::ReceiptNotFound)));
}

#[test]
fn test_list_policies_and_receipts_pagination() {
    let (env, contract_id, token_id, principal, agent, merchant) = setup_env();
    let client = OrbitMeterContractClient::new(&env, &contract_id);

    for _ in 0..3 {
        client.create_policy(
            &principal,
            &agent,
            &token_id,
            &20_000_000,
            &10_000_000,
            &(1_766_000_000 + 7200),
            &symbol_short!("batch"),
        );
    }
    client.charge_agent(&1, &merchant, &5_000_000, &symbol_short!("r1"));
    client.charge_agent(&2, &merchant, &7_000_000, &symbol_short!("r2"));

    let policies = client.list_policies(&1, &10);
    assert_eq!(policies.len(), 3);
    assert_eq!(policies.get(0).unwrap().policy_id, 1);
    assert_eq!(policies.get(2).unwrap().policy_id, 3);

    let receipts = client.list_receipts(&1, &10);
    assert_eq!(receipts.len(), 2);
    assert_eq!(receipts.get(1).unwrap().amount, 7_000_000);
}
