# Demo transcript — full MilestoneVault lifecycle on a Yaci devnet

Run: 2026-12-01 15:21 UTC (22:21 WIB), `npm run demo` in `off-chain/`
against Yaci DevKit (cardano-node 11.0.1, protocol magic 42, 1s slots).
Grant: 100 ADA total — tranche 0: 40 ADA (approved), tranche 1: 60 ADA
(rejected, recovered). Approver threshold: 2-of-3.

```
[demo] devnet slot config — {"zeroTime":1796133668000,"zeroSlot":0,"slotLength":1000,"startEpoch":0,"epochLength":600}
[demo] wallets funded — treasury=addr_test1qz2q6qqgcl3ynw6whmavvvz4vt5dnut9n52c0q67xhqs2qwfd0qrrdwcguf7gw3fckh43f62xftvttgv36nmg37hnuuseqy067
[demo] grant planned — grantId=dd69ce63ef2cfdb885080e6dcc8409addfb2a93e233f8c7bd963b01f9c6aa873 total=100000000 lovelace
[demo] scripts derived — registryPolicy=5b096f4ff05e5b86696f66ce10a9510c5649fad55ee6893600a589f5 gateHash=9c76f21469ec3e6b824e4457ba62d0be49f6c468e4a428119bad6f1f
[demo] registry address — addr_test1wpdsjm607p09hpnfdanvuy9f2yx9vj06640wdzfkqzjcnagxnmk7r
[demo] create-registry confirmed — 7bfd753ed80bbcfe8f0640e7b41b470246cc0397bc03e7b86c2353752fd761a5
[demo] register-gate confirmed — ee0d295e21773e9bef66fbec1290aa9c4bb561585ddadd46b8245f4e6e9ea61c
[demo] lock-tranche-0 confirmed — f3b84df5c4b82d4a2844d96309215b3afcb75b8c814c54b495aabd0717e775a4
[demo] lock-tranche-1 confirmed — 11e34567504c0f0ed257e90ee313e0cb61d420c5e390e83960a209ac87a99018
[demo] claim-before-approval rejected as expected — TxBuildError: script evaluation failed (gate: milestone not Approved)
[demo] approve-milestone-0 confirmed — 83fd206f9d246333c0171b8a578d822f857428d7c7014ad445577da0da0f3aa1
[demo] waiting for mid-window partial claim point — 75s
[demo] partial-claim-0 confirmed — 3832bdaf9d91520ad3afe517c52793ee3f95cef84df7e17982926e824b3e896f
[demo] partial claim paid — 15538058 lovelace (net of fees)
[demo] waiting for tranche 0 to fully vest — 139s
[demo] full-claim-0 confirmed — 80c34710e82d2bab5bce8a1b20aa648b3705d2103976f472e6557ed76d558640
[demo] full claim paid — 23740952 lovelace (net of fees)
[demo] reject-milestone-1 confirmed — c7574f6977efcd881ac1b873cbc3e846849b3954f765d0a877839b0ad6327ec6
[demo] claim-after-reject rejected as expected — TxBuildError: script evaluation failed (gate: milestone Rejected)
[demo] waiting for tranche 1 recovery time — 238s
[demo] recover-tranche-1 confirmed — a5921c2b0167d9bc7c1a98e905d81ab7036a4da9b9ac910b3cbe08dd8384a8fe
[demo] recovery paid — 59737849 lovelace (net of fees)
[demo] DEMO PASSED: full MilestoneVault lifecycle verified on-chain
```

Final on-chain grant status at end of run: tranche 0 `Approved`
(evidence hash `aa95a71d…b2446`, fully claimed, 0 remaining);
tranche 1 `Rejected` (0 claimable, remainder recovered by treasury).

What this proves, step by step:

1. Registry creation mints the one-shot registry NFT and locks the grant
   datum (approvers, threshold, milestones).
2. The gate stake credential is registered so withdraw-0 authorization
   can run.
3. Both tranches lock into unmodified ContractsLibrary linear vesting
   with the gate as beneficiary credential.
4. A claim before approval fails script evaluation (gate invariant G1).
5. A 2-of-3 approver decision records `Approved` with the evidence hash.
6. A mid-window partial claim pays the vested portion (15.54 ADA of
   40 ADA at ~40% elapsed) and keeps the remainder locked.
7. After the vesting end, the full claim pays the remainder (23.74 ADA
   net of fees).
8. A 2-of-3 rejection records `Rejected`; a subsequent claim fails
   script evaluation.
9. After `recoveryTime`, the treasury recovers the rejected tranche
   (59.74 ADA net of fees) through vesting `Cancel`.

Reproduce: start the devnet (`just -f devnet/Justfile up`), then
`just -f off-chain/Justfile demo`.
