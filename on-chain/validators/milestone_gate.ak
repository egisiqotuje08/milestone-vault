//// MilestoneVault claim gate: the script credential named as `beneficiary`
//// in every tranche's ContractsLibrary vesting datum. Invoked via
//// withdraw-0 during a vesting `Claim`; approves only when the pinned
//// registry records the milestone as Approved and the beneficiary signed.
//// See `spec/PROTOCOL.md` §4.3.
////
//// Parameterized by the registry NFT (policy + name), the grant id, and
//// the vesting script hash, so one gate instance serves exactly one grant.

use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use milestone_vault/logic
use milestone_vault/types.{GateRedeemer}

validator milestone_gate(
  registry_policy: PolicyId,
  registry_token: AssetName,
  grant_id: ByteArray,
  vesting_hash: ByteArray,
) {
  withdraw(redeemer: GateRedeemer, account: Credential, tx: Transaction) {
    logic.validate_gate(
      registry_policy,
      registry_token,
      grant_id,
      vesting_hash,
      redeemer,
      account,
      tx,
    )
  }

  // One-time stake-credential registration (and deregistration) so the
  // withdraw-0 pattern can run. See spec G4.
  publish(_redeemer: Data, certificate: Certificate, _tx: Transaction) {
    logic.validate_publish(certificate)
  }

  else(_) {
    fail
  }
}
