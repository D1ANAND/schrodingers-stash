#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    auth::{Context, CustomAccountInterface},
    crypto::Hash,
    Bytes, BytesN, Env, Vec,
};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280; // ~1 day
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PqError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAuthMode = 3,
    MissingEd25519Key = 4,
    ContextTooLong = 5,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum AuthMode {
    PqOnly = 0,
    HybridEd25519AndPq = 1,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HybridSignature {
    pub ed25519: BytesN<64>,
    pub ml_dsa65: BytesN<3309>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AccountSignature {
    MlDsa65(BytesN<3309>),
    Hybrid(HybridSignature),
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    MlDsaPubKey,
    Ed25519PubKey,
    AuthMode,
    Context,
}

#[contract]
pub struct PqController;

#[contractimpl]
impl PqController {
    /// Initialize the ML-DSA-65 smart account.
    /// If `ed25519_public_key` is provided, mode is `HybridEd25519AndPq`; otherwise `PqOnly`.
    /// `context` is the FIPS 204 domain separation string (0..=255 bytes; empty by default).
    pub fn initialize(
        env: Env,
        ml_dsa_public_key: BytesN<1952>,
        ed25519_public_key: Option<BytesN<32>>,
        context: Bytes,
    ) -> Result<(), PqError> {
        if env.storage().instance().has(&DataKey::MlDsaPubKey) {
            return Err(PqError::AlreadyInitialized);
        }
        if context.len() > 255 {
            return Err(PqError::ContextTooLong);
        }

        let mode = match ed25519_public_key {
            Some(ed_pk) => {
                env.storage().instance().set(&DataKey::Ed25519PubKey, &ed_pk);
                AuthMode::HybridEd25519AndPq
            }
            None => AuthMode::PqOnly,
        };

        env.storage()
            .instance()
            .set(&DataKey::MlDsaPubKey, &ml_dsa_public_key);
        env.storage().instance().set(&DataKey::AuthMode, &mode);
        env.storage().instance().set(&DataKey::Context, &context);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
        Ok(())
    }

    /// Extend the contract instance TTL.
    pub fn extend_ttl(env: Env, threshold: u32, extend_to: u32) {
        env.storage().instance().extend_ttl(threshold, extend_to);
    }

    pub fn get_ml_dsa_public_key(env: Env) -> Result<BytesN<1952>, PqError> {
        env.storage()
            .instance()
            .get(&DataKey::MlDsaPubKey)
            .ok_or(PqError::NotInitialized)
    }

    pub fn get_ed25519_public_key(env: Env) -> Option<BytesN<32>> {
        env.storage().instance().get(&DataKey::Ed25519PubKey)
    }

    pub fn get_auth_mode(env: Env) -> Result<AuthMode, PqError> {
        env.storage()
            .instance()
            .get(&DataKey::AuthMode)
            .ok_or(PqError::NotInitialized)
    }

    pub fn get_context(env: Env) -> Bytes {
        env.storage()
            .instance()
            .get(&DataKey::Context)
            .unwrap_or_else(|| Bytes::new(&env))
    }
}

#[contractimpl]
impl CustomAccountInterface for PqController {
    type Signature = AccountSignature;
    type Error = PqError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signatures: Self::Signature,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        let public_key: BytesN<1952> = env
            .storage()
            .instance()
            .get(&DataKey::MlDsaPubKey)
            .ok_or(PqError::NotInitialized)?;
        let mode: AuthMode = env
            .storage()
            .instance()
            .get(&DataKey::AuthMode)
            .ok_or(PqError::NotInitialized)?;
        let context: Bytes = env
            .storage()
            .instance()
            .get(&DataKey::Context)
            .unwrap_or_else(|| Bytes::new(&env));

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        let payload_bytes: Bytes = signature_payload.into();

        match (mode, signatures) {
            (AuthMode::PqOnly, AccountSignature::MlDsa65(signature)) => {
                // Native Protocol 30 CAP-87 host function (no software/Wasm fallback).
                env.crypto()
                    .ml_dsa_65_verify(&public_key, &payload_bytes, &signature, &context);
                Ok(())
            }
            (AuthMode::HybridEd25519AndPq, AccountSignature::Hybrid(hybrid)) => {
                let ed_pk: BytesN<32> = env
                    .storage()
                    .instance()
                    .get(&DataKey::Ed25519PubKey)
                    .ok_or(PqError::MissingEd25519Key)?;

                // Verify classic Ed25519 first (cheap), then native CAP-87 ML-DSA-65.
                env.crypto()
                    .ed25519_verify(&ed_pk, &payload_bytes, &hybrid.ed25519);
                env.crypto()
                    .ml_dsa_65_verify(&public_key, &payload_bytes, &hybrid.ml_dsa65, &context);
                Ok(())
            }
            _ => Err(PqError::InvalidAuthMode),
        }
    }
}
