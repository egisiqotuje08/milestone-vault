//// MilestoneVault registry validator: mints the one-shot registry NFT and
//// guards milestone decisions. Thin wrapper over `milestone_vault/logic`;
//// see `spec/PROTOCOL.md` §4.1-§4.2.
////
//// Parameterized by the seed UTxO (spent at mint, guaranteeing uniqueness)
//// and the registry NFT name. The validator's own hash is the NFT policy
//// and the registry address payment credential.

use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use milestone_vault/logic
use milestone_vault/types.{
  RegistryDatum, RegistryMintRedeemer, RegistryRedeemer,
}

validator milestone_registry(
  seed_utxo: OutputReference,
  token_name: AssetName,
) {
  mint(_redeemer: RegistryMintRedeemer, own_policy: PolicyId, tx: Transaction) {
    logic.validate_mint(seed_utxo, token_name, own_policy, tx)
  }

  spend(
    datum: Option<RegistryDatum>,
    redeemer: RegistryRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(registry_datum) = datum
    logic.validate_decision(registry_datum, redeemer, own_ref, tx)
  }

  else(_) {
    fail
  }
}
