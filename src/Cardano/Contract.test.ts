import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { Utf8 } from "../Codecs/index.js"
import * as Contract from "./Contract.js"
import * as Ledger from "./Ledger/index.js"
import * as Network from "./Network/index.js"
import * as ScriptContext from "./ScriptContext.js"
import * as TxBuilder from "./TxBuilder.js"
import * as Uplc from "./Uplc/index.js"

const txHash = "11".repeat(32) as Ledger.TxHash.TxHash
const seedRef = Ledger.UTxORef.make(txHash, 0)
const admin = "22".repeat(28) as Ledger.PubKeyHash.PubKeyHash
const secondAdmin = "33".repeat(28) as Ledger.PubKeyHash.PubKeyHash
const thirdAdmin = "44".repeat(28) as Ledger.PubKeyHash.PubKeyHash

const contract = Effect.runSync(Contract.make(seedRef))
const contractHash = Uplc.Script.hash(contract)
const adminAsset = `${contractHash}${Buffer.from("Admin").toString("hex")}`
const validatorAsset = `${contractHash}${Buffer.from("Validator").toString("hex")}`
const contractAddress = Effect.runSync(
  Ledger.Address.script(contractHash).pipe(
    Effect.provideService(Network.IsMainnet, false)
  )
)

const seedUTxO: Ledger.UTxO.UTxO = {
  ref: seedRef,
  output: {
    address: Ledger.Address.make(false, Ledger.Credential.makePubKey(admin)),
    assets: { "": 10_000_000n }
  }
}

const adminValidator = Effect.runSync(Contract.makeAdminValidator(admin))
const secondValidator = Effect.runSync(Contract.makeAdminValidator(secondAdmin))
const thirdValidator = Effect.runSync(Contract.makeAdminValidator(thirdAdmin))

const makeEndpoint = (
  index: number,
  name: string,
  validator: Uplc.Script.Script<2> | Uplc.Script.Script<3>,
  asset = validatorAsset
): Ledger.UTxO.UTxO => ({
  ref: Ledger.UTxORef.make(txHash, index),
  output: {
    address: contractAddress,
    assets: { "": 2_000_000n, [asset]: 1n },
    datum: Uplc.Data.makeByteArrayData(Utf8.encode(name)),
    refScript: validator
  }
})

const adminEndpoint = makeEndpoint(1, "Admin", adminValidator, adminAsset)
const targetEndpoint = makeEndpoint(2, "Target", secondValidator)
const secondAdminEndpoint = makeEndpoint(
  3,
  "Second Admin",
  secondValidator,
  adminAsset
)

const provideContract =
  (utxos: Ledger.UTxO.UTxO[] = [adminEndpoint, targetEndpoint]) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(Contract.Contract, contract),
      Effect.provideService(Network.IsMainnet, false),
      Effect.provideService(Network.Params.params, Network.Params.testParams),
      Effect.provideService(Network.UTxOsAt, (address) =>
        Effect.succeed(address === contractAddress ? utxos : [])
      ),
      Effect.provideService(TxBuilder.GetDatum, (hash) =>
        Effect.fail(new TxBuilder.DatumNotFound(hash))
      ),
      Effect.provideService(Network.UTxO, (ref) =>
        ref === seedRef
          ? Effect.succeed(seedUTxO)
          : Effect.fail(new Network.UTxONotFound(ref))
      )
    )

const makeTx = (
  scriptHash: Ledger.ValidatorHash.ValidatorHash,
  signers: Ledger.PubKeyHash.PubKeyHash[]
): Ledger.Tx.Tx => {
  const rewardAddress = Ledger.RewardAddress.make(
    false,
    Ledger.Credential.makeValidator(scriptHash)
  )

  return {
    body: {
      inputs: [],
      outputs: [],
      fee: 0n,
      dcerts: [],
      withdrawals: [[rewardAddress, 0n]],
      minted: {},
      collateral: [],
      signers,
      totalCollateral: 0n,
      refInputs: []
    },
    witnesses: {
      signatures: [],
      datums: [],
      redeemers: [
        {
          _tag: "Rewarding",
          withdrawalIndex: 0,
          data: Uplc.Data.makeListData([]),
          cost: { cpu: 0n, mem: 0n }
        }
      ],
      nativeScripts: [],
      v1Scripts: [],
      v2Scripts: [],
      v3Scripts: [],
      v2RefScripts: [],
      v3RefScripts: []
    },
    isValid: true
  }
}

describe("Contract.makeAdminValidator", () => {
  const evalAdmin = (signers: Ledger.PubKeyHash.PubKeyHash[]) => {
    const tx = makeTx(Uplc.Script.hash(adminValidator), signers)
    const args = Effect.runSync(
      ScriptContext.makeArgs(3, tx, 0).pipe(
        Effect.provideService(Network.IsMainnet, false),
        Effect.provideService(Network.Params.params, Network.Params.testParams)
      )
    )

    return Effect.runSync(Uplc.Script.eval(adminValidator, args))
  }

  it("accepts its admin signature", () => {
    expect(evalAdmin([admin]).value._tag).toBe("Success")
  })

  it("rejects a missing or different admin signature", () => {
    expect(evalAdmin([]).value._tag).toBe("Failure")
    expect(evalAdmin([secondAdmin]).value._tag).toBe("Failure")
  })

  it("authorizes its combined registration certificate", () => {
    const certificate: Ledger.DCert.DCert = {
      _tag: "RegistrationAndVoteDelegation",
      credential: Ledger.Credential.makeValidator(
        Uplc.Script.hash(adminValidator)
      ),
      drep: Ledger.DRep.alwaysAbstain,
      deposit: BigInt(Network.Params.testParams.stakeAddrDeposit)
    }
    const base = makeTx(Uplc.Script.hash(adminValidator), [admin])
    const tx: Ledger.Tx.Tx = {
      ...base,
      body: { ...base.body, dcerts: [certificate] },
      witnesses: {
        ...base.witnesses,
        redeemers: [
          {
            _tag: "Certifying",
            dcertIndex: 0,
            data: Uplc.Data.makeListData([]),
            cost: { cpu: 0n, mem: 0n }
          }
        ]
      }
    }
    const args = Effect.runSync(
      ScriptContext.makeArgs(3, tx, 0).pipe(
        Effect.provideService(Network.IsMainnet, false),
        Effect.provideService(Network.Params.params, Network.Params.testParams)
      )
    )

    expect(
      Effect.runSync(Uplc.Script.eval(adminValidator, args)).value._tag
    ).toBe("Success")
  })
})

describe("Contract.init", () => {
  it("creates and registers the initial Admin endpoint", () => {
    const builder = Effect.runSync(
      TxBuilder.start.pipe(Contract.initEffect(admin), provideContract([]))
    )

    expect(builder.inputs.map(({ ref }) => ref)).toContain(seedRef)
    expect(builder.signers).toContain(admin)
    expect(builder.minted[adminAsset]).toBe(1n)
    expect(builder.dcerts).toEqual([
      {
        _tag: "RegistrationAndVoteDelegation",
        credential: Ledger.Credential.makeValidator(
          Uplc.Script.hash(adminValidator)
        ),
        drep: Ledger.DRep.alwaysAbstain,
        deposit: BigInt(Network.Params.testParams.stakeAddrDeposit)
      }
    ])
    expect(builder.certifyingRedeemers).toContainEqual({
      dcert: builder.dcerts[0],
      redeemer: Uplc.Data.makeListData([])
    })
    expect(builder.outputs).toContainEqual({
      address: contractAddress,
      assets: { [adminAsset]: 1n },
      datum: Uplc.Data.makeByteArrayData(Utf8.encode("Admin")),
      refScript: adminValidator
    })

    const redeemer = builder.mintingRedeemers[0]?.redeemer
    expect(typeof redeemer).toBe("function")

    if (typeof redeemer === "function") {
      expect(
        redeemer({
          ...makeTx(Uplc.Script.hash(adminValidator), [admin]),
          body: {
            ...makeTx(Uplc.Script.hash(adminValidator), [admin]).body,
            inputs: [seedUTxO]
          }
        })
      ).toEqual(Uplc.Data.makeConstrData(0, [Uplc.Data.makeIntData(0)]))
    }
  })
})

describe("Contract.callEndpoint", () => {
  it("references the named validator and forwards args as ListData", () => {
    const arg = Uplc.Data.makeIntData(42)
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin", arg),
        provideContract()
      )
    )

    expect(builder.refInputs).toEqual([adminEndpoint])
    expect(builder.withdrawals).toHaveLength(1)
    expect(builder.withdrawals[0]?.lovelace).toBe(0n)
    expect(builder.rewardingRedeemers[0]?.redeemer).toEqual(
      Uplc.Data.makeListData([arg])
    )
  })

  it("rejects a repeated call to the same endpoint", () => {
    const result = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.callEndpointEffect("Admin"),
        provideContract(),
        Effect.result
      )
    )

    expect(result._tag).toBe("Failure")
  })
})

describe("Contract authorization", () => {
  it("accepts an Admin-token reference input and matching withdrawal", () => {
    const rewardAddress = Ledger.RewardAddress.make(
      false,
      Ledger.Credential.makeValidator(Uplc.Script.hash(adminValidator))
    )
    const redeemer = Uplc.Data.makeConstrData(1, [
      Uplc.Data.makeIntData(0),
      Uplc.Data.makeIntData(0)
    ])
    const tx: Ledger.Tx.Tx = {
      ...makeTx(Uplc.Script.hash(adminValidator), [admin]),
      body: {
        ...makeTx(Uplc.Script.hash(adminValidator), [admin]).body,
        refInputs: [adminEndpoint],
        withdrawals: [[rewardAddress, 0n]],
        minted: { [`${contractHash}01`]: 1n }
      },
      witnesses: {
        ...makeTx(Uplc.Script.hash(adminValidator), [admin]).witnesses,
        redeemers: [
          {
            _tag: "Minting",
            policyIndex: 0,
            data: redeemer,
            cost: { cpu: 0n, mem: 0n }
          },
          {
            _tag: "Rewarding",
            withdrawalIndex: 0,
            data: Uplc.Data.makeListData([]),
            cost: { cpu: 0n, mem: 0n }
          }
        ]
      }
    }
    const args = Effect.runSync(
      ScriptContext.makeArgs(3, tx, 0).pipe(
        Effect.provideService(Network.IsMainnet, false),
        Effect.provideService(Network.Params.params, Network.Params.testParams)
      )
    )

    expect(Effect.runSync(Uplc.Script.eval(contract, args)).value._tag).toBe(
      "Success"
    )
  })

  it("builds the Admin authorization redeemer", () => {
    const mintedAsset = `${contractHash}01`
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.mintEffect({ [mintedAsset]: 1n }),
        provideContract()
      )
    )
    const redeemer = builder.mintingRedeemers[0]?.redeemer

    expect(typeof redeemer).toBe("function")

    if (typeof redeemer === "function") {
      const rewardAddress = builder.withdrawals[0]?.address

      if (rewardAddress === undefined) {
        throw new Error("expected endpoint withdrawal")
      }

      const tx = makeTx(Uplc.Script.hash(adminValidator), [admin])

      expect(
        redeemer({
          ...tx,
          body: {
            ...tx.body,
            refInputs: builder.refInputs,
            withdrawals: [[rewardAddress, 0n]],
            minted: { [mintedAsset]: 1n }
          }
        })
      ).toEqual(
        Uplc.Data.makeConstrData(1, [
          Uplc.Data.makeIntData(0),
          Uplc.Data.makeIntData(0)
        ])
      )
    }
  })

  it("builds the Validator authorization redeemer", () => {
    const mintedAsset = `${contractHash}01`
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Target"),
        Contract.mintEffect({ [mintedAsset]: 1n }),
        provideContract()
      )
    )
    const redeemer = builder.mintingRedeemers[0]?.redeemer

    expect(typeof redeemer).toBe("function")

    if (typeof redeemer === "function") {
      const rewardAddress = builder.withdrawals[0]?.address

      if (rewardAddress === undefined) {
        throw new Error("expected endpoint withdrawal")
      }

      const tx = makeTx(Uplc.Script.hash(secondValidator), [secondAdmin])

      expect(
        redeemer({
          ...tx,
          body: {
            ...tx.body,
            refInputs: builder.refInputs,
            withdrawals: [[rewardAddress, 0n]],
            minted: { [mintedAsset]: 1n }
          }
        })
      ).toEqual(
        Uplc.Data.makeConstrData(2, [
          Uplc.Data.makeIntData(0),
          Uplc.Data.makeIntData(0)
        ])
      )
    }
  })

  it("enforces the Validator route's reserved-token restriction", () => {
    const rewardAddress = Ledger.RewardAddress.make(
      false,
      Ledger.Credential.makeValidator(Uplc.Script.hash(secondValidator))
    )
    const redeemer = Uplc.Data.makeConstrData(2, [
      Uplc.Data.makeIntData(0),
      Uplc.Data.makeIntData(0)
    ])
    const evaluate = (minted: Ledger.Assets.Assets) => {
      const base = makeTx(Uplc.Script.hash(secondValidator), [secondAdmin])
      const tx: Ledger.Tx.Tx = {
        ...base,
        body: {
          ...base.body,
          refInputs: [targetEndpoint],
          withdrawals: [[rewardAddress, 0n]],
          minted
        },
        witnesses: {
          ...base.witnesses,
          redeemers: [
            {
              _tag: "Minting",
              policyIndex: 0,
              data: redeemer,
              cost: { cpu: 0n, mem: 0n }
            },
            {
              _tag: "Rewarding",
              withdrawalIndex: 0,
              data: Uplc.Data.makeListData([]),
              cost: { cpu: 0n, mem: 0n }
            }
          ]
        }
      }
      const args = Effect.runSync(
        ScriptContext.makeArgs(3, tx, 0).pipe(
          Effect.provideService(Network.IsMainnet, false),
          Effect.provideService(
            Network.Params.params,
            Network.Params.testParams
          )
        )
      )

      return Effect.runSync(Uplc.Script.eval(contract, args)).value._tag
    }

    expect(evaluate({ [`${contractHash}01`]: 1n })).toBe("Success")
    expect(evaluate({ [adminAsset]: 1n })).toBe("Failure")
    expect(evaluate({ [validatorAsset]: -1n })).toBe("Failure")
  })

  it("authorizes a canonical V3 certifying purpose", () => {
    const rewardAddress = Ledger.RewardAddress.make(
      false,
      Ledger.Credential.makeValidator(Uplc.Script.hash(secondValidator))
    )
    const certificate: Ledger.DCert.DCert = {
      _tag: "RegistrationAndVoteDelegation",
      credential: Ledger.Credential.makeValidator(contractHash),
      drep: Ledger.DRep.alwaysAbstain,
      deposit: BigInt(Network.Params.testParams.stakeAddrDeposit)
    }
    const base = makeTx(Uplc.Script.hash(secondValidator), [secondAdmin])
    const tx: Ledger.Tx.Tx = {
      ...base,
      body: {
        ...base.body,
        refInputs: [targetEndpoint],
        withdrawals: [[rewardAddress, 0n]],
        dcerts: [certificate]
      },
      witnesses: {
        ...base.witnesses,
        redeemers: [
          {
            _tag: "Certifying",
            dcertIndex: 0,
            data: Uplc.Data.makeConstrData(2, [
              Uplc.Data.makeIntData(0),
              Uplc.Data.makeIntData(0)
            ]),
            cost: { cpu: 0n, mem: 0n }
          },
          {
            _tag: "Rewarding",
            withdrawalIndex: 0,
            data: Uplc.Data.makeListData([]),
            cost: { cpu: 0n, mem: 0n }
          }
        ]
      }
    }
    const args = Effect.runSync(
      ScriptContext.makeArgs(3, tx, 0).pipe(
        Effect.provideService(Network.IsMainnet, false),
        Effect.provideService(Network.Params.params, Network.Params.testParams)
      )
    )

    expect(Effect.runSync(Uplc.Script.eval(contract, args)).value._tag).toBe(
      "Success"
    )
  })
})

describe("Contract validator management", () => {
  it("adds and registers a named validator", () => {
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.addValidatorEffect("Target", secondValidator),
        provideContract([adminEndpoint])
      )
    )

    expect(builder.minted[validatorAsset]).toBe(1n)
    expect(builder.outputs[0]).toMatchObject({
      address: contractAddress,
      assets: { [validatorAsset]: 1n },
      datum: Uplc.Data.makeByteArrayData(Utf8.encode("Target")),
      refScript: secondValidator
    })
    expect(builder.dcerts).toContainEqual({
      _tag: "RegistrationAndVoteDelegation",
      credential: Ledger.Credential.makeValidator(
        Uplc.Script.hash(secondValidator)
      ),
      drep: Ledger.DRep.alwaysAbstain,
      deposit: BigInt(Network.Params.testParams.stakeAddrDeposit)
    })
    expect(builder.certifyingRedeemers).toContainEqual({
      dcert: builder.dcerts[0],
      redeemer: Uplc.Data.makeListData([])
    })
  })

  it("adds and registers a named Admin", () => {
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.addAdminEffect("Second Admin", secondValidator),
        provideContract([adminEndpoint])
      )
    )

    expect(builder.minted[adminAsset]).toBe(1n)
    expect(builder.outputs[0]).toMatchObject({
      assets: { [adminAsset]: 1n },
      datum: Uplc.Data.makeByteArrayData(Utf8.encode("Second Admin")),
      refScript: secondValidator
    })
    expect(builder.dcerts).toContainEqual({
      _tag: "RegistrationAndVoteDelegation",
      credential: Ledger.Credential.makeValidator(
        Uplc.Script.hash(secondValidator)
      ),
      drep: Ledger.DRep.alwaysAbstain,
      deposit: BigInt(Network.Params.testParams.stakeAddrDeposit)
    })
  })

  it("requires an Admin endpoint for validator management", () => {
    const result = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Target"),
        Contract.addValidatorEffect("Other", thirdValidator),
        provideContract(),
        Effect.result
      )
    )

    expect(result._tag).toBe("Failure")
  })

  it("removes a validator, its vote delegation and stake registration", () => {
    const arg = Uplc.Data.makeIntData(7)
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.removeValidatorEffect("Target", arg),
        provideContract()
      )
    )

    expect(builder.inputs).toContainEqual(targetEndpoint)
    expect(builder.minted[validatorAsset]).toBe(-1n)
    expect(builder.dcerts).toContainEqual({
      _tag: "Deregistration",
      credential: Ledger.Credential.makeValidator(
        Uplc.Script.hash(secondValidator)
      )
    })
    expect(builder.certifyingRedeemers[0]?.redeemer).toEqual(
      Uplc.Data.makeListData([arg])
    )
  })

  it("updates a changed validator without minting a Validator token", () => {
    const arg = Uplc.Data.makeIntData(9)
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.updateValidatorEffect("Target", thirdValidator, arg),
        provideContract()
      )
    )

    expect(builder.inputs).toContainEqual(targetEndpoint)
    expect(builder.minted[validatorAsset]).toBeUndefined()
    expect(builder.outputs[0]).toMatchObject({
      assets: { [validatorAsset]: 1n },
      datum: Uplc.Data.makeByteArrayData(Utf8.encode("Target")),
      refScript: thirdValidator
    })
    expect(builder.dcerts).toEqual([
      {
        _tag: "Deregistration",
        credential: Ledger.Credential.makeValidator(
          Uplc.Script.hash(secondValidator)
        )
      },
      {
        _tag: "RegistrationAndVoteDelegation",
        credential: Ledger.Credential.makeValidator(
          Uplc.Script.hash(thirdValidator)
        ),
        drep: Ledger.DRep.alwaysAbstain,
        deposit: BigInt(Network.Params.testParams.stakeAddrDeposit)
      }
    ])
    expect(builder.certifyingRedeemers[0]?.redeemer).toEqual(
      Uplc.Data.makeListData([arg])
    )
    expect(builder.certifyingRedeemers[1]).toEqual({
      dcert: builder.dcerts[1],
      redeemer: Uplc.Data.makeListData([])
    })
  })

  it("preserves the Admin token when updating an Admin endpoint", () => {
    const builder = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Second Admin"),
        Contract.updateValidatorEffect("Admin", thirdValidator),
        provideContract([adminEndpoint, targetEndpoint, secondAdminEndpoint])
      )
    )

    expect(builder.inputs).toContainEqual(adminEndpoint)
    expect(builder.minted[adminAsset]).toBeUndefined()
    expect(builder.outputs[0]).toMatchObject({
      assets: { [adminAsset]: 1n },
      datum: Uplc.Data.makeByteArrayData(Utf8.encode("Admin")),
      refScript: thirdValidator
    })
  })

  it("rejects an unchanged validator", () => {
    const result = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.updateValidatorEffect("Target", secondValidator),
        provideContract(),
        Effect.result
      )
    )

    expect(result._tag).toBe("Failure")
  })

  it("doesn't let a validator authorize its own removal", () => {
    const result = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Target"),
        Contract.removeValidatorEffect("Target"),
        provideContract(),
        Effect.result
      )
    )

    expect(result._tag).toBe("Failure")
  })
})

describe("Contract reserved authority tokens", () => {
  it("rejects generic minting and spending", () => {
    for (const asset of [adminAsset, validatorAsset]) {
      const otherContractUTxO: Ledger.UTxO.UTxO = {
        ref: Ledger.UTxORef.make(txHash, 3),
        output: {
          address: contractAddress,
          assets: { [asset]: 1n }
        }
      }

      const mintResult = Effect.runSync(
        TxBuilder.start.pipe(
          Contract.callEndpointEffect("Admin"),
          Contract.mintEffect({ [asset]: 1n }),
          provideContract(),
          Effect.result
        )
      )
      const spendResult = Effect.runSync(
        TxBuilder.start.pipe(
          Contract.callEndpointEffect("Admin"),
          Contract.spendEffect(otherContractUTxO),
          provideContract(),
          Effect.result
        )
      )

      expect(mintResult._tag).toBe("Failure")
      expect(spendResult._tag).toBe("Failure")
    }
  })
})
