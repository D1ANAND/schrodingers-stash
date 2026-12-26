use ml_dsa::{
    signature::Signer, EncodedVerifyingKey, Keypair, MlDsa65, SigningKey,
};
use soroban_sdk::{
    auth::{Context, ContractContext},
    testutils::{Address as _, Events, Ledger, MuxedAddress as _},
    token, vec, xdr, Address, Bytes, BytesN, Env, IntoVal, MuxedAddress, String, Symbol,
};

use pq_controller::{AccountSignature, PqController, PqControllerClient};
use usdt0_token::{Usdt0Token, Usdt0TokenClient};
use vault_mux::{PayoutItem, VaultError, VaultMux, VaultMuxClient};

fn setup_test_token<'a>(
    env: &Env,
    admin: &Address,
    name: &str,
    symbol: &str,
) -> (Address, Usdt0TokenClient<'a>, token::Client<'a>) {
    let token_id = env.register(Usdt0Token, ());
    let admin_client = Usdt0TokenClient::new(env, &token_id);
    admin_client.initialize(
        admin,
        &7,
        &String::from_str(env, name),
        &String::from_str(env, symbol),
    );
    let token_client = token::Client::new(env, &token_id);
    (token_id, admin_client, token_client)
}

fn generate_mldsa65_keypair(seed_byte: u8) -> (SigningKey<MlDsa65>, [u8; 1952]) {
    let mut seed = [0u8; 32];
    seed[0] = seed_byte;
    let ssk = SigningKey::<MlDsa65>::from_seed(&seed.into());
    let encoded_vk: EncodedVerifyingKey<MlDsa65> = ssk.verifying_key().encode();
    let vk_bytes: [u8; 1952] = encoded_vk
        .as_slice()
        .try_into()
        .expect("ML-DSA-65 pubkey must be 1952 bytes");
    (ssk, vk_bytes)
}

fn sign_mldsa65(ssk: &SigningKey<MlDsa65>, msg: &[u8]) -> [u8; 3309] {
    let sig = ssk.sign(msg);
    sig.encode()
        .as_slice()
        .try_into()
        .expect("ML-DSA-65 signature must be 3309 bytes")
}

fn count_contract_events(env: &Env, contract_id: &Address, name: &str) -> usize {
    let target = xdr::ScVal::Symbol(name.try_into().expect("valid symbol"));
    env.events()
        .all()
        .filter_by_contract(contract_id)
        .events()
        .iter()
        .filter(|ev| match &ev.body {
            xdr::ContractEventBody::V0(body) => body.topics.first() == Some(&target),
        })
        .count()
}

#[test]
fn test_muxed_deposits_and_isolation() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let controller = Address::generate(&env);
    let tenant_a = Address::generate(&env);
    let tenant_b = Address::generate(&env);

    let (eurc_id, eurc_admin, eurc_token) = setup_test_token(&env, &admin, "Euro Coin", "EURC");
    let (usdt0_id, usdt0_admin, usdt0_token) =
        setup_test_token(&env, &admin, "Tether USD0", "USDT0");

    let vault_id = env.register(VaultMux, ());
    let vault = VaultMuxClient::new(&env, &vault_id);
    vault.initialize(&admin, &controller, &vec![&env, eurc_id.clone(), usdt0_id.clone()]);

    let eurc_amount: i128 = 250_0000000; // 250 EURC
    let usdt0_amount: i128 = 500_0000000; // 500 USDT0
    eurc_admin.mint(&tenant_a, &eurc_amount);
    usdt0_admin.mint(&tenant_b, &usdt0_amount);

    // Deposit EURC to sub_id = 1001 and USDT0 to sub_id = 1002 via CAP-84 MuxedAddress.
    let muxed_1001 = MuxedAddress::new(vault_id.clone(), 1001u64);
    let muxed_1002 = MuxedAddress::new(vault_id.clone(), 1002u64);

    let new_bal_a = vault.deposit_muxed(&tenant_a, &muxed_1001, &eurc_id, &eurc_amount);
    assert_eq!(new_bal_a, eurc_amount);
    assert_eq!(
        count_contract_events(&env, &vault_id, "vault_deposit"),
        1,
        "expected VaultDeposit event for sub_id 1001"
    );

    let new_bal_b = vault.deposit_muxed(&tenant_b, &muxed_1002, &usdt0_id, &usdt0_amount);
    assert_eq!(new_bal_b, usdt0_amount);
    assert_eq!(
        count_contract_events(&env, &vault_id, "vault_deposit"),
        1,
        "expected VaultDeposit event for sub_id 1002"
    );

    // Verify strict per-tenant and per-asset isolation.
    assert_eq!(vault.get_balance(&eurc_id, &1001), eurc_amount);
    assert_eq!(vault.get_balance(&eurc_id, &1002), 0);
    assert_eq!(vault.get_balance(&usdt0_id, &1001), 0);
    assert_eq!(vault.get_balance(&usdt0_id, &1002), usdt0_amount);

    // Verify solvency invariant: on-chain SAC balance >= total_liabilities[asset].
    let eurc_liab = vault.get_total_liability(&eurc_id);
    let usdt0_liab = vault.get_total_liability(&usdt0_id);
    assert_eq!(eurc_liab, eurc_amount);
    assert_eq!(usdt0_liab, usdt0_amount);
    assert!(eurc_token.balance(&vault_id) >= eurc_liab);
    assert!(usdt0_token.balance(&vault_id) >= usdt0_liab);

    // Event emission already verified immediately after each deposit_muxed call above.
}

#[test]
fn test_rejects_unlisted_asset() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let controller = Address::generate(&env);
    let user = Address::generate(&env);

    let (eurc_id, _eurc_admin, _eurc_token) = setup_test_token(&env, &admin, "Euro Coin", "EURC");
    let (rogue_id, rogue_admin, rogue_token) =
        setup_test_token(&env, &admin, "Rogue Token", "ROGUE");

    let vault_id = env.register(VaultMux, ());
    let vault = VaultMuxClient::new(&env, &vault_id);
    vault.initialize(&admin, &controller, &vec![&env, eurc_id.clone()]);

    let amount: i128 = 100_0000000;
    rogue_admin.mint(&user, &amount);

    let muxed = MuxedAddress::new(vault_id.clone(), 42u64);
    let res = vault.try_deposit_muxed(&user, &muxed, &rogue_id, &amount);
    assert_eq!(res, Err(Ok(VaultError::AssetNotAllowed)));

    // State must remain completely unchanged.
    assert_eq!(vault.get_balance(&rogue_id, &42), 0);
    assert_eq!(vault.get_total_liability(&rogue_id), 0);
    assert_eq!(rogue_token.balance(&vault_id), 0);
    assert_eq!(rogue_token.balance(&user), amount);
}

#[test]
fn test_mldsa_auth_valid_and_invalid() {
    let env = Env::default();

    let (kp, pk_bytes) = generate_mldsa65_keypair(7);
    let pq_id = env.register(PqController, ());
    let pq_client = PqControllerClient::new(&env, &pq_id);

    let pk = BytesN::<1952>::from_array(&env, &pk_bytes);
    let ctx = Bytes::new(&env);
    pq_client.initialize(&pk, &None, &ctx);

    let payload_arr = [0xABu8; 32];
    let payload_hash = BytesN::from_array(&env, &payload_arr);
    let valid_sig_arr = sign_mldsa65(&kp, &payload_arr);
    let valid_sig = AccountSignature::MlDsa65(BytesN::from_array(&env, &valid_sig_arr));

    let auth_contexts: soroban_sdk::Vec<Context> = vec![
        &env,
        Context::Contract(ContractContext {
            contract: Address::generate(&env),
            fn_name: Symbol::new(&env, "execute_batch_payout"),
            args: vec![&env],
        }),
    ];

    // 1. Valid ML-DSA-65 signature must succeed via native Protocol 30 CAP-87 host fn.
    let valid_res = env.try_invoke_contract_check_auth::<pq_controller::PqError>(
        &pq_id,
        &payload_hash,
        valid_sig.into_val(&env),
        &auth_contexts,
    );
    assert!(valid_res.is_ok(), "valid ML-DSA-65 signature should pass");

    // 2. 1-bit flipped signature must fail (host panics).
    let mut bad_sig_arr = valid_sig_arr;
    bad_sig_arr[0] ^= 0x01;
    let bad_sig = AccountSignature::MlDsa65(BytesN::from_array(&env, &bad_sig_arr));
    let flipped_res = env.try_invoke_contract_check_auth::<pq_controller::PqError>(
        &pq_id,
        &payload_hash,
        bad_sig.into_val(&env),
        &auth_contexts,
    );
    assert!(
        flipped_res.is_err(),
        "1-bit flipped ML-DSA-65 signature must be rejected"
    );

    // 3. Tampered payload digest must fail.
    let mut tampered_arr = payload_arr;
    tampered_arr[31] ^= 0x80;
    let tampered_hash = BytesN::from_array(&env, &tampered_arr);
    let tampered_res = env.try_invoke_contract_check_auth::<pq_controller::PqError>(
        &pq_id,
        &tampered_hash,
        AccountSignature::MlDsa65(BytesN::from_array(&env, &valid_sig_arr)).into_val(&env),
        &auth_contexts,
    );
    assert!(
        tampered_res.is_err(),
        "tampered payload digest must be rejected"
    );
}

#[test]
fn test_nonce_replay_and_expired_deadline() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);

    let admin = Address::generate(&env);
    let controller = Address::generate(&env);
    let payer = Address::generate(&env);
    let recipient = Address::generate(&env);

    let (eurc_id, eurc_admin, _eurc_token) = setup_test_token(&env, &admin, "Euro Coin", "EURC");
    let vault_id = env.register(VaultMux, ());
    let vault = VaultMuxClient::new(&env, &vault_id);
    vault.initialize(&admin, &controller, &vec![&env, eurc_id.clone()]);

    eurc_admin.mint(&payer, &100_0000000);
    vault.deposit_muxed(
        &payer,
        &MuxedAddress::new(vault_id.clone(), 1001),
        &eurc_id,
        &100_0000000,
    );

    assert_eq!(vault.get_batch_nonce(), 1);

    let batch_id = BytesN::from_array(&env, &[1u8; 32]);
    let payouts = vec![
        &env,
        PayoutItem {
            recipient: recipient.clone(),
            asset: eurc_id.clone(),
            amount: 10_0000000,
            sub_id: 1001,
        },
    ];
    let deadline_ms = 1_700_000_060_000u64; // +60s

    // Valid batch at nonce = 1 succeeds and bumps nonce to 2.
    let result = vault.execute_batch_payout(&batch_id, &payouts, &deadline_ms, &1);
    assert_eq!(result.nonce, 1);
    assert_eq!(result.succeeded, 1);
    assert_eq!(result.quarantined, 0);
    assert_eq!(vault.get_batch_nonce(), 2);

    // Exact replay with nonce = 1 reverts with InvalidNonce.
    let replay_res = vault.try_execute_batch_payout(&batch_id, &payouts, &deadline_ms, &1);
    assert_eq!(replay_res, Err(Ok(VaultError::InvalidNonce)));

    // Expired deadline (ledger_timestamp_ms > deadline_ms) reverts with BatchExpired.
    let batch_id_2 = BytesN::from_array(&env, &[2u8; 32]);
    let expired_deadline_ms = 1_699_999_999_000u64; // 1s before current ledger timestamp
    let expired_res = vault.try_execute_batch_payout(&batch_id_2, &payouts, &expired_deadline_ms, &2);
    assert_eq!(expired_res, Err(Ok(VaultError::BatchExpired)));
    assert_eq!(vault.get_batch_nonce(), 2);
}

#[test]
fn test_batch_10_payouts_with_quarantine() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);
    env.cost_estimate().budget().reset_unlimited();

    let admin = Address::generate(&env);
    let controller = Address::generate(&env);
    let depositor = Address::generate(&env);

    let (eurc_id, eurc_admin, eurc_token) = setup_test_token(&env, &admin, "Euro Coin", "EURC");
    let (usdt0_id, usdt0_admin, usdt0_token) =
        setup_test_token(&env, &admin, "Tether USD0", "USDT0");

    let vault_id = env.register(VaultMux, ());
    let vault = VaultMuxClient::new(&env, &vault_id);
    vault.initialize(&admin, &controller, &vec![&env, eurc_id.clone(), usdt0_id.clone()]);

    // Seed 500 EURC into sub_id 1001 and 500 USDT0 into sub_id 1002.
    let initial_eurc: i128 = 500_0000000;
    let initial_usdt0: i128 = 500_0000000;
    eurc_admin.mint(&depositor, &initial_eurc);
    usdt0_admin.mint(&depositor, &initial_usdt0);
    vault.deposit_muxed(
        &depositor,
        &MuxedAddress::new(vault_id.clone(), 1001),
        &eurc_id,
        &initial_eurc,
    );
    vault.deposit_muxed(
        &depositor,
        &MuxedAddress::new(vault_id.clone(), 1002),
        &usdt0_id,
        &initial_usdt0,
    );

    // Build 10 mixed EURC / USDT0 payouts. Index 4 is blocked to trigger quarantine.
    let mut payouts = soroban_sdk::Vec::new(&env);
    let mut expected_eurc_paid: i128 = 0;
    let mut expected_usdt0_paid: i128 = 0;
    let mut blocked_recipient: Option<Address> = None;

    for i in 0u32..10u32 {
        let recipient = Address::generate(&env);
        let is_eurc = i % 2 == 0;
        let asset = if is_eurc { eurc_id.clone() } else { usdt0_id.clone() };
        let sub_id = if is_eurc { 1001u64 } else { 1002u64 };
        let amount: i128 = (10 + i as i128) * 1_0000000;

        if i == 4 {
            // Block recipient on EURC token to simulate missing trustline failure.
            eurc_admin.set_blocked(&recipient, &true);
            blocked_recipient = Some(recipient.clone());
        } else if is_eurc {
            expected_eurc_paid += amount;
        } else {
            expected_usdt0_paid += amount;
        }

        payouts.push_back(PayoutItem {
            recipient,
            asset,
            amount,
            sub_id,
        });
    }

    let batch_id = BytesN::from_array(&env, &[0x42u8; 32]);
    let deadline_ms = 1_700_000_120_000u64;

    env.cost_estimate().budget().reset_default();
    let result = vault.execute_batch_payout(&batch_id, &payouts, &deadline_ms, &1);
    let cpu_insns = env.cost_estimate().budget().cpu_instruction_cost();
    let mem_bytes = env.cost_estimate().budget().memory_bytes_cost();
    let quarantined_events = count_contract_events(&env, &vault_id, "payout_quarantined");
    let payout_events = count_contract_events(&env, &vault_id, "vault_payout");
    let batch_events = count_contract_events(&env, &vault_id, "batch_executed");

    println!(
        "PROTOCOL_30_BATCH_10_FOOTPRINT cpu_insns={} mem_bytes={}",
        cpu_insns, mem_bytes
    );

    assert_eq!(result.succeeded, 9);
    assert_eq!(result.quarantined, 1);

    // Liabilities must decrease by EXACTLY the 9 succeeded amounts.
    assert_eq!(
        vault.get_total_liability(&eurc_id),
        initial_eurc - expected_eurc_paid
    );
    assert_eq!(
        vault.get_total_liability(&usdt0_id),
        initial_usdt0 - expected_usdt0_paid
    );
    assert_eq!(
        vault.get_balance(&eurc_id, &1001),
        initial_eurc - expected_eurc_paid
    );
    assert_eq!(
        vault.get_balance(&usdt0_id, &1002),
        initial_usdt0 - expected_usdt0_paid
    );

    // Solvency invariant still holds after quarantine restoration.
    assert!(eurc_token.balance(&vault_id) >= vault.get_total_liability(&eurc_id));
    assert!(usdt0_token.balance(&vault_id) >= vault.get_total_liability(&usdt0_id));

    // Verify quarantined item stored under (batch_id, 4).
    let quarantined = vault
        .get_quarantined_payout(&batch_id, &4)
        .expect("index 4 must be quarantined");
    assert_eq!(quarantined.recipient, blocked_recipient.unwrap());
    assert_eq!(quarantined.asset, eurc_id);
    assert_eq!(quarantined.amount, 14_0000000);

    // Verify PayoutQuarantined, VaultPayout (9), and BatchExecuted (1) events were emitted.
    assert_eq!(quarantined_events, 1, "expected 1 PayoutQuarantined event");
    assert_eq!(payout_events, 9, "expected 9 VaultPayout events");
    assert_eq!(batch_events, 1, "expected 1 BatchExecuted event");
}
