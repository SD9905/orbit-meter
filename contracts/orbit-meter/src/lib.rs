#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    Symbol, Vec,
};

const BUMP_THRESHOLD: u32 = 17_280; // ~1 day of ledgers
const BUMP_AMOUNT: u32 = 518_400; // ~30 days of ledgers
const MAX_PAGE_SIZE: u32 = 50;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OrbitError {
    InvalidAmount = 1,
    InvalidExpiry = 2,
    InvalidPerCallCap = 3,
    PolicyNotFound = 4,
    PolicyInactive = 5,
    PolicyExpired = 6,
    ExceedsPerCallCap = 7,
    InsufficientBudget = 8,
    ReceiptNotFound = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Policy(u64),
    Receipt(u64),
    Stats,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicy {
    pub policy_id: u64,
    pub principal: Address,
    pub agent: Address,
    pub token: Address,
    pub budget_cap: i128,
    pub spent: i128,
    pub max_per_call: i128,
    pub call_count: u32,
    pub created_at: u64,
    pub expires_at: u64,
    pub active: bool,
    pub label: Symbol,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub receipt_id: u64,
    pub policy_id: u64,
    pub agent: Address,
    pub merchant: Address,
    pub amount: i128,
    pub resource: Symbol,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultStats {
    pub policy_count: u64,
    pub receipt_count: u64,
    pub active_policies: u64,
    pub total_locked: i128,
    pub total_settled: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyCreated {
    #[topic]
    pub policy_id: u64,
    pub principal: Address,
    pub agent: Address,
    pub token: Address,
    pub budget_cap: i128,
    pub max_per_call: i128,
    pub expires_at: u64,
    pub label: Symbol,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentCharged {
    #[topic]
    pub policy_id: u64,
    pub receipt_id: u64,
    pub agent: Address,
    pub merchant: Address,
    pub amount: i128,
    pub resource: Symbol,
    pub remaining_budget: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyToppedUp {
    #[topic]
    pub policy_id: u64,
    pub principal: Address,
    pub amount: i128,
    pub new_budget_cap: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyRevoked {
    #[topic]
    pub policy_id: u64,
    pub principal: Address,
    pub agent: Address,
    pub refund: i128,
}

fn load_stats(env: &Env) -> VaultStats {
    env.storage()
        .instance()
        .get(&DataKey::Stats)
        .unwrap_or(VaultStats {
            policy_count: 0,
            receipt_count: 0,
            active_policies: 0,
            total_locked: 0,
            total_settled: 0,
        })
}

fn save_stats(env: &Env, stats: &VaultStats) {
    env.storage().instance().set(&DataKey::Stats, stats);
    env.storage()
        .instance()
        .extend_ttl(BUMP_THRESHOLD, BUMP_AMOUNT);
}

#[contract]
pub struct OrbitMeterContract;

#[contractimpl]
impl OrbitMeterContract {
    /// Creates a policy-scoped agent payment allowance and escrows `budget_cap` tokens in the vault.
    #[allow(clippy::too_many_arguments)]
    pub fn create_policy(
        env: Env,
        principal: Address,
        agent: Address,
        token: Address,
        budget_cap: i128,
        max_per_call: i128,
        expires_at: u64,
        label: Symbol,
    ) -> Result<u64, OrbitError> {
        principal.require_auth();

        if budget_cap <= 0 {
            return Err(OrbitError::InvalidAmount);
        }
        if max_per_call <= 0 || max_per_call > budget_cap {
            return Err(OrbitError::InvalidPerCallCap);
        }
        let now = env.ledger().timestamp();
        if expires_at <= now {
            return Err(OrbitError::InvalidExpiry);
        }

        // Pull escrowed funds from the principal into the OrbitMeter vault.
        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&principal, &env.current_contract_address(), &budget_cap);

        let mut stats = load_stats(&env);
        stats.policy_count += 1;
        stats.active_policies += 1;
        stats.total_locked += budget_cap;
        let policy_id = stats.policy_count;

        let policy = AgentPolicy {
            policy_id,
            principal: principal.clone(),
            agent: agent.clone(),
            token: token.clone(),
            budget_cap,
            spent: 0,
            max_per_call,
            call_count: 0,
            created_at: now,
            expires_at,
            active: true,
            label: label.clone(),
        };

        let key = DataKey::Policy(policy_id);
        env.storage().persistent().set(&key, &policy);
        env.storage()
            .persistent()
            .extend_ttl(&key, BUMP_THRESHOLD, BUMP_AMOUNT);
        save_stats(&env, &stats);

        PolicyCreated {
            policy_id,
            principal,
            agent,
            token,
            budget_cap,
            max_per_call,
            expires_at,
            label,
        }
        .publish(&env);

        Ok(policy_id)
    }

    /// Executes an authorized micro-payment from an agent's escrowed policy to a merchant (e.g. x402 API).
    pub fn charge_agent(
        env: Env,
        policy_id: u64,
        merchant: Address,
        amount: i128,
        resource: Symbol,
    ) -> Result<u64, OrbitError> {
        let key = DataKey::Policy(policy_id);
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(OrbitError::PolicyNotFound)?;

        if !policy.active {
            return Err(OrbitError::PolicyInactive);
        }
        let now = env.ledger().timestamp();
        if now > policy.expires_at {
            return Err(OrbitError::PolicyExpired);
        }

        // Only the scoped AI agent signs per-request micro-payments.
        policy.agent.require_auth();

        if amount <= 0 {
            return Err(OrbitError::InvalidAmount);
        }
        if amount > policy.max_per_call {
            return Err(OrbitError::ExceedsPerCallCap);
        }
        let remaining = policy.budget_cap - policy.spent;
        if amount > remaining {
            return Err(OrbitError::InsufficientBudget);
        }

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&env.current_contract_address(), &merchant, &amount);

        policy.spent += amount;
        policy.call_count += 1;
        let new_remaining = policy.budget_cap - policy.spent;

        env.storage().persistent().set(&key, &policy);
        env.storage()
            .persistent()
            .extend_ttl(&key, BUMP_THRESHOLD, BUMP_AMOUNT);

        let mut stats = load_stats(&env);
        stats.receipt_count += 1;
        stats.total_locked -= amount;
        stats.total_settled += amount;
        let receipt_id = stats.receipt_count;

        let receipt = Receipt {
            receipt_id,
            policy_id,
            agent: policy.agent.clone(),
            merchant: merchant.clone(),
            amount,
            resource: resource.clone(),
            timestamp: now,
        };
        let receipt_key = DataKey::Receipt(receipt_id);
        env.storage().persistent().set(&receipt_key, &receipt);
        env.storage()
            .persistent()
            .extend_ttl(&receipt_key, BUMP_THRESHOLD, BUMP_AMOUNT);
        save_stats(&env, &stats);

        AgentCharged {
            policy_id,
            receipt_id,
            agent: policy.agent,
            merchant,
            amount,
            resource,
            remaining_budget: new_remaining,
        }
        .publish(&env);

        Ok(receipt_id)
    }

    /// Adds more escrowed budget to an active policy. Only callable by the principal.
    pub fn top_up_policy(env: Env, policy_id: u64, amount: i128) -> Result<i128, OrbitError> {
        let key = DataKey::Policy(policy_id);
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(OrbitError::PolicyNotFound)?;

        if !policy.active {
            return Err(OrbitError::PolicyInactive);
        }
        policy.principal.require_auth();

        if amount <= 0 {
            return Err(OrbitError::InvalidAmount);
        }

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&policy.principal, &env.current_contract_address(), &amount);

        policy.budget_cap += amount;
        let new_remaining = policy.budget_cap - policy.spent;

        env.storage().persistent().set(&key, &policy);
        env.storage()
            .persistent()
            .extend_ttl(&key, BUMP_THRESHOLD, BUMP_AMOUNT);

        let mut stats = load_stats(&env);
        stats.total_locked += amount;
        save_stats(&env, &stats);

        PolicyToppedUp {
            policy_id,
            principal: policy.principal,
            amount,
            new_budget_cap: policy.budget_cap,
        }
        .publish(&env);

        Ok(new_remaining)
    }

    /// Instant kill-switch: revokes an active policy and refunds all unspent escrowed funds to the principal.
    pub fn revoke_policy(env: Env, policy_id: u64) -> Result<i128, OrbitError> {
        let key = DataKey::Policy(policy_id);
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(OrbitError::PolicyNotFound)?;

        if !policy.active {
            return Err(OrbitError::PolicyInactive);
        }
        policy.principal.require_auth();

        policy.active = false;
        let refund = policy.budget_cap - policy.spent;

        if refund > 0 {
            let token_client = token::Client::new(&env, &policy.token);
            token_client.transfer(&env.current_contract_address(), &policy.principal, &refund);
        }

        env.storage().persistent().set(&key, &policy);
        env.storage()
            .persistent()
            .extend_ttl(&key, BUMP_THRESHOLD, BUMP_AMOUNT);

        let mut stats = load_stats(&env);
        if stats.active_policies > 0 {
            stats.active_policies -= 1;
        }
        stats.total_locked -= refund;
        save_stats(&env, &stats);

        PolicyRevoked {
            policy_id,
            principal: policy.principal,
            agent: policy.agent,
            refund,
        }
        .publish(&env);

        Ok(refund)
    }

    /// Returns a single policy by ID.
    pub fn get_policy(env: Env, policy_id: u64) -> Result<AgentPolicy, OrbitError> {
        env.storage()
            .persistent()
            .get(&DataKey::Policy(policy_id))
            .ok_or(OrbitError::PolicyNotFound)
    }

    /// Returns a single payment receipt by ID.
    pub fn get_receipt(env: Env, receipt_id: u64) -> Result<Receipt, OrbitError> {
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(receipt_id))
            .ok_or(OrbitError::ReceiptNotFound)
    }

    /// Returns aggregate vault statistics.
    pub fn get_stats(env: Env) -> VaultStats {
        load_stats(&env)
    }

    /// Returns remaining spendable balance for a policy (0 if revoked or expired).
    pub fn remaining_budget(env: Env, policy_id: u64) -> Result<i128, OrbitError> {
        let policy = Self::get_policy(env.clone(), policy_id)?;
        if !policy.active || env.ledger().timestamp() > policy.expires_at {
            return Ok(0);
        }
        Ok(policy.budget_cap - policy.spent)
    }

    /// Lists up to `limit` (capped at 50) policies starting from `start_id` (1-based).
    pub fn list_policies(env: Env, start_id: u64, limit: u32) -> Vec<AgentPolicy> {
        let stats = load_stats(&env);
        let start = if start_id == 0 { 1 } else { start_id };
        let cap = if limit == 0 || limit > MAX_PAGE_SIZE {
            MAX_PAGE_SIZE
        } else {
            limit
        };
        let mut out = Vec::new(&env);
        let mut id = start;
        let mut count = 0u32;
        while id <= stats.policy_count && count < cap {
            if let Some(p) = env
                .storage()
                .persistent()
                .get::<DataKey, AgentPolicy>(&DataKey::Policy(id))
            {
                out.push_back(p);
                count += 1;
            }
            id += 1;
        }
        out
    }

    /// Lists up to `limit` (capped at 50) payment receipts starting from `start_id` (1-based).
    pub fn list_receipts(env: Env, start_id: u64, limit: u32) -> Vec<Receipt> {
        let stats = load_stats(&env);
        let start = if start_id == 0 { 1 } else { start_id };
        let cap = if limit == 0 || limit > MAX_PAGE_SIZE {
            MAX_PAGE_SIZE
        } else {
            limit
        };
        let mut out = Vec::new(&env);
        let mut id = start;
        let mut count = 0u32;
        while id <= stats.receipt_count && count < cap {
            if let Some(r) = env
                .storage()
                .persistent()
                .get::<DataKey, Receipt>(&DataKey::Receipt(id))
            {
                out.push_back(r);
                count += 1;
            }
            id += 1;
        }
        out
    }
}

#[cfg(test)]
mod test;
