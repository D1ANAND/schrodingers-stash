#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, MuxedAddress, Vec,
};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280; // ~1 day at 5s ledgers
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 17_280;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400;
const MAX_BATCH_SIZE: u32 = 10;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    AssetNotAllowed = 3,
    InvalidAmount = 4,
    InvalidDestination = 5,
    Overflow = 6,
    SolvencyViolation = 7,
    InvalidBatchSize = 8,
    BatchExpired = 9,
    InvalidNonce = 10,
    BatchAlreadyExecuted = 11,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutItem {
    pub recipient: Address,
    pub asset: Address,
    pub amount: i128,
    pub sub_id: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchResult {
    pub batch_id: BytesN<32>,
    pub nonce: u64,
    pub succeeded: u32,
    pub quarantined: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum InstanceKey {
    Admin,
    AllowedAssets,
    PayoutController,
    BatchNonce,
}

#[contracttype]
#[derive(Clone)]
pub enum PersistentKey {
    VirtualBalance(Address, u64),
    TotalLiability(Address),
    QuarantinedPayout(BytesN<32>, u32),
    UsedBatchId(BytesN<32>),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultDeposit {
    #[topic]
    pub asset: Address,
    #[topic]
    pub sub_id: u64,
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultPayout {
    #[topic]
    pub batch_id: BytesN<32>,
    #[topic]
    pub asset: Address,
    pub sub_id: u64,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutQuarantined {
    #[topic]
    pub batch_id: BytesN<32>,
    #[topic]
    pub index: u32,
    pub asset: Address,
    pub sub_id: u64,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchExecuted {
    #[topic]
    pub batch_id: BytesN<32>,
    pub nonce: u64,
    pub succeeded: u32,
    pub quarantined: u32,
}

#[contract]
pub struct VaultMux;

#[contractimpl]
impl VaultMux {
    /// Initialize the shared CAP-84 omnibus vault.
    pub fn initialize(
        env: Env,
        admin: Address,
        payout_controller: Address,
        allowed_assets: Vec<Address>,
    ) -> Result<(), VaultError> {
        if env.storage().instance().has(&InstanceKey::Admin) {
            return Err(VaultError::AlreadyInitialized);
        }

        env.storage().instance().set(&InstanceKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&InstanceKey::PayoutController, &payout_controller);
        env.storage()
            .instance()
            .set(&InstanceKey::AllowedAssets, &allowed_assets);
        env.storage().instance().set(&InstanceKey::BatchNonce, &1u64);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        Ok(())
    }

    /// Add an allowlisted stablecoin asset contract (admin only).
    pub fn add_allowed_asset(env: Env, asset: Address) -> Result<(), VaultError> {
        let admin = Self::require_admin(&env)?;
        admin.require_auth();

        let mut assets: Vec<Address> = env
            .storage()
            .instance()
            .get(&InstanceKey::AllowedAssets)
            .unwrap_or_else(|| Vec::new(&env));
        if !assets.contains(&asset) {
            assets.push_back(asset);
            env.storage()
                .instance()
                .set(&InstanceKey::AllowedAssets, &assets);
        }
        Self::bump_instance(&env);
        Ok(())
    }

    /// Rotate the payout controller address (admin only).
    pub fn set_payout_controller(env: Env, payout_controller: Address) -> Result<(), VaultError> {
        let admin = Self::require_admin(&env)?;
        admin.require_auth();

        env.storage()
            .instance()
            .set(&InstanceKey::PayoutController, &payout_controller);
        Self::bump_instance(&env);
        Ok(())
    }

    /// Deposit an allowlisted asset into a tenant/agent muxed sub-account.
    /// Accepts CAP-84 `MuxedAddress` (`W...` strkey); plain `Address` rejects `W...`.
    pub fn deposit_muxed(
        env: Env,
        from: Address,
        to: MuxedAddress,
        asset: Address,
        amount: i128,
    ) -> Result<i128, VaultError> {
        Self::ensure_initialized(&env)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        if to.address() != env.current_contract_address() {
            return Err(VaultError::InvalidDestination);
        }
        if !Self::is_asset_allowed(&env, &asset) {
            return Err(VaultError::AssetNotAllowed);
        }

        let sub_id: u64 = to.id().unwrap_or(0);
        from.require_auth();

        let vault_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&from, &vault_addr, &amount);

        let bal_key = PersistentKey::VirtualBalance(asset.clone(), sub_id);
        let liab_key = PersistentKey::TotalLiability(asset.clone());

        let current_bal: i128 = env.storage().persistent().get(&bal_key).unwrap_or(0);
        let current_liab: i128 = env.storage().persistent().get(&liab_key).unwrap_or(0);

        let new_bal = current_bal.checked_add(amount).ok_or(VaultError::Overflow)?;
        let new_liab = current_liab
            .checked_add(amount)
            .ok_or(VaultError::Overflow)?;

        // Strict solvency invariant: on-chain SAC balance must cover total virtual liabilities.
        let onchain_balance = token_client.balance(&vault_addr);
        if onchain_balance < new_liab {
            return Err(VaultError::SolvencyViolation);
        }

        env.storage().persistent().set(&bal_key, &new_bal);
        env.storage().persistent().set(&liab_key, &new_liab);
        env.storage().persistent().extend_ttl(
            &bal_key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
        env.storage().persistent().extend_ttl(
            &liab_key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
        Self::bump_instance(&env);

        VaultDeposit {
            asset,
            sub_id,
            from,
            amount,
        }
        .publish(&env);

        Ok(new_bal)
    }

    /// Execute up to 10 payouts in a single batch authorized by `payout_controller` (ML-DSA-65).
    /// Individual transfer failures are quarantined instead of reverting the entire batch.
    pub fn execute_batch_payout(
        env: Env,
        batch_id: BytesN<32>,
        payouts: Vec<PayoutItem>,
        deadline_ms: u64,
        nonce: u64,
    ) -> Result<BatchResult, VaultError> {
        let controller: Address = env
            .storage()
            .instance()
            .get(&InstanceKey::PayoutController)
            .ok_or(VaultError::NotInitialized)?;
        controller.require_auth();

        let count = payouts.len();
        if count == 0 || count > MAX_BATCH_SIZE {
            return Err(VaultError::InvalidBatchSize);
        }

        // CAP-88 millisecond deadline enforcement (Protocol 30 rounds ledger timestamp to whole seconds).
        let ledger_timestamp_ms = env.ledger().timestamp().saturating_mul(1000);
        if ledger_timestamp_ms > deadline_ms {
            return Err(VaultError::BatchExpired);
        }

        // Replay protection via monotonic nonce and batch_id uniqueness.
        let stored_nonce: u64 = env
            .storage()
            .instance()
            .get(&InstanceKey::BatchNonce)
            .unwrap_or(1);
        if nonce != stored_nonce {
            return Err(VaultError::InvalidNonce);
        }
        let batch_used_key = PersistentKey::UsedBatchId(batch_id.clone());
        if env.storage().persistent().has(&batch_used_key) {
            return Err(VaultError::BatchAlreadyExecuted);
        }

        let next_nonce = stored_nonce.checked_add(1).ok_or(VaultError::Overflow)?;
        env.storage()
            .instance()
            .set(&InstanceKey::BatchNonce, &next_nonce);
        env.storage().persistent().set(&batch_used_key, &true);
        env.storage().persistent().extend_ttl(
            &batch_used_key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );

        let vault_addr = env.current_contract_address();
        let mut succeeded: u32 = 0;
        let mut quarantined: u32 = 0;

        for idx in 0..count {
            let item = payouts.get(idx).unwrap();
            let can_attempt = item.amount > 0 && Self::is_asset_allowed(&env, &item.asset);

            let bal_key = PersistentKey::VirtualBalance(item.asset.clone(), item.sub_id);
            let liab_key = PersistentKey::TotalLiability(item.asset.clone());
            let current_bal: i128 = env.storage().persistent().get(&bal_key).unwrap_or(0);
            let current_liab: i128 = env.storage().persistent().get(&liab_key).unwrap_or(0);

            if !can_attempt || current_bal < item.amount || current_liab < item.amount {
                Self::quarantine_item(&env, &batch_id, idx, &item);
                quarantined += 1;
                continue;
            }

            // Deduct before external token call (checks-effects-interactions).
            let new_bal = current_bal - item.amount;
            let new_liab = current_liab - item.amount;
            env.storage().persistent().set(&bal_key, &new_bal);
            env.storage().persistent().set(&liab_key, &new_liab);

            let token_client = token::Client::new(&env, &item.asset);
            match token_client.try_transfer(&vault_addr, &item.recipient, &item.amount) {
                Ok(Ok(())) => {
                    env.storage().persistent().extend_ttl(
                        &bal_key,
                        PERSISTENT_LIFETIME_THRESHOLD,
                        PERSISTENT_BUMP_AMOUNT,
                    );
                    env.storage().persistent().extend_ttl(
                        &liab_key,
                        PERSISTENT_LIFETIME_THRESHOLD,
                        PERSISTENT_BUMP_AMOUNT,
                    );
                    succeeded += 1;
                    VaultPayout {
                        batch_id: batch_id.clone(),
                        asset: item.asset,
                        sub_id: item.sub_id,
                        recipient: item.recipient,
                        amount: item.amount,
                    }
                    .publish(&env);
                }
                _ => {
                    // Restore virtual balance & liability on individual transfer failure.
                    env.storage().persistent().set(&bal_key, &current_bal);
                    env.storage().persistent().set(&liab_key, &current_liab);
                    Self::quarantine_item(&env, &batch_id, idx, &item);
                    quarantined += 1;
                }
            }
        }

        Self::bump_instance(&env);

        BatchExecuted {
            batch_id: batch_id.clone(),
            nonce: stored_nonce,
            succeeded,
            quarantined,
        }
        .publish(&env);

        Ok(BatchResult {
            batch_id,
            nonce: stored_nonce,
            succeeded,
            quarantined,
        })
    }

    // --- Read Helpers ---

    pub fn get_balance(env: Env, asset: Address, sub_id: u64) -> i128 {
        env.storage()
            .persistent()
            .get(&PersistentKey::VirtualBalance(asset, sub_id))
            .unwrap_or(0)
    }

    pub fn get_total_liability(env: Env, asset: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&PersistentKey::TotalLiability(asset))
            .unwrap_or(0)
    }

    pub fn get_batch_nonce(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&InstanceKey::BatchNonce)
            .unwrap_or(1)
    }

    pub fn get_quarantined_payout(
        env: Env,
        batch_id: BytesN<32>,
        index: u32,
    ) -> Option<PayoutItem> {
        env.storage()
            .persistent()
            .get(&PersistentKey::QuarantinedPayout(batch_id, index))
    }

    pub fn get_allowed_assets(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&InstanceKey::AllowedAssets)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn get_payout_controller(env: Env) -> Result<Address, VaultError> {
        env.storage()
            .instance()
            .get(&InstanceKey::PayoutController)
            .ok_or(VaultError::NotInitialized)
    }

    pub fn get_admin(env: Env) -> Result<Address, VaultError> {
        env.storage()
            .instance()
            .get(&InstanceKey::Admin)
            .ok_or(VaultError::NotInitialized)
    }

    // --- TTL Extension Helpers ---

    pub fn extend_instance_ttl(env: Env, threshold: u32, extend_to: u32) {
        env.storage().instance().extend_ttl(threshold, extend_to);
    }

    pub fn extend_balance_ttl(
        env: Env,
        asset: Address,
        sub_id: u64,
        threshold: u32,
        extend_to: u32,
    ) {
        let bal_key = PersistentKey::VirtualBalance(asset.clone(), sub_id);
        let liab_key = PersistentKey::TotalLiability(asset);
        if env.storage().persistent().has(&bal_key) {
            env.storage()
                .persistent()
                .extend_ttl(&bal_key, threshold, extend_to);
        }
        if env.storage().persistent().has(&liab_key) {
            env.storage()
                .persistent()
                .extend_ttl(&liab_key, threshold, extend_to);
        }
    }

    // --- Internal Helpers ---

    fn ensure_initialized(env: &Env) -> Result<(), VaultError> {
        if !env.storage().instance().has(&InstanceKey::Admin) {
            return Err(VaultError::NotInitialized);
        }
        Ok(())
    }

    fn require_admin(env: &Env) -> Result<Address, VaultError> {
        env.storage()
            .instance()
            .get(&InstanceKey::Admin)
            .ok_or(VaultError::NotInitialized)
    }

    fn is_asset_allowed(env: &Env, asset: &Address) -> bool {
        let assets: Vec<Address> = env
            .storage()
            .instance()
            .get(&InstanceKey::AllowedAssets)
            .unwrap_or_else(|| Vec::new(env));
        assets.contains(asset)
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
    }

    fn quarantine_item(env: &Env, batch_id: &BytesN<32>, index: u32, item: &PayoutItem) {
        let key = PersistentKey::QuarantinedPayout(batch_id.clone(), index);
        env.storage().persistent().set(&key, item);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
        PayoutQuarantined {
            batch_id: batch_id.clone(),
            index,
            asset: item.asset.clone(),
            sub_id: item.sub_id,
            recipient: item.recipient.clone(),
            amount: item.amount,
        }
        .publish(env);
    }
}
