import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import * as Contract from "./Contract.js"
import * as Ledger from "./Ledger/index.js"
import * as Network from "./Network/index.js"
import * as ScriptContext from "./ScriptContext.js"
import * as TxBuilder from "./TxBuilder.js"
import * as Uplc from "./Uplc/index.js"
import { Utf8 } from "../Codecs/index.js"

const txHash = "11".repeat(32) as Ledger.TxHash.TxHash
const seedRef = Ledger.UTxORef.make(txHash, 0)
const admin = "22".repeat(28) as Ledger.PubKeyHash.PubKeyHash
const secondAdmin = "33".repeat(28) as Ledger.PubKeyHash.PubKeyHash
const thirdAdmin = "44".repeat(28) as Ledger.PubKeyHash.PubKeyHash

const contract = Effect.runSync(Contract.make(seedRef))
const contractHash = Uplc.Script.hash(contract)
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
  validator: Uplc.Script.Script<2> | Uplc.Script.Script<3>
): Ledger.UTxO.UTxO => ({
  ref: Ledger.UTxORef.make(txHash, index),
  output: {
    address: contractAddress,
    assets: { "": 2_000_000n, [validatorAsset]: 1n },
    datum: Uplc.Data.makeByteArrayData(Utf8.encode(name)),
    refScript: validator
  }
})

const adminEndpoint = makeEndpoint(1, "Admin", adminValidator)
const targetEndpoint = makeEndpoint(2, "Target", secondValidator)

const provideContract =
  (utxos: Ledger.UTxO.UTxO[] = [adminEndpoint, targetEndpoint]) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(Contract.Contract, contract),
      Effect.provideService(Network.IsMainnet, false),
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
    expect(evalAdmin([admin]).value._tag).toBe("Right")
  })

  it("rejects a missing or different admin signature", () => {
    expect(evalAdmin([]).value._tag).toBe("Left")
    expect(evalAdmin([secondAdmin]).value._tag).toBe("Left")
  })
})

describe("Contract.init", () => {
  it("creates and registers the initial Admin endpoint", () => {
    const builder = Effect.runSync(
      TxBuilder.start.pipe(Contract.initEffect(admin), provideContract([]))
    )

    expect(builder.inputs.map(({ ref }) => ref)).toContain(seedRef)
    expect(builder.signers).toContain(admin)
    expect(builder.minted[validatorAsset]).toBe(1n)
    expect(builder.dcerts).toEqual([
      {
        _tag: "Registration",
        credential: Ledger.Credential.makeValidator(
          Uplc.Script.hash(adminValidator)
        )
      }
    ])
    expect(builder.outputs).toContainEqual({
      address: contractAddress,
      assets: { [validatorAsset]: 1n },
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
        Effect.either
      )
    )

    expect(result._tag).toBe("Left")
  })
})

describe("Contract authorization", () => {
  it("accepts a Validator-token reference input and matching withdrawal", () => {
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
      "Right"
    )
  })

  it("builds the current two-index authorization redeemer", () => {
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
      _tag: "Registration",
      credential: Ledger.Credential.makeValidator(
        Uplc.Script.hash(secondValidator)
      )
    })
  })

  it("removes a validator and deregisters it with ListData args", () => {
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
        _tag: "Registration",
        credential: Ledger.Credential.makeValidator(
          Uplc.Script.hash(thirdValidator)
        )
      }
    ])
    expect(builder.certifyingRedeemers[0]?.redeemer).toEqual(
      Uplc.Data.makeListData([arg])
    )
  })

  it("rejects an unchanged validator", () => {
    const result = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.updateValidatorEffect("Target", secondValidator),
        provideContract(),
        Effect.either
      )
    )

    expect(result._tag).toBe("Left")
  })

  it("doesn't let a validator authorize its own removal", () => {
    const result = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Target"),
        Contract.removeValidatorEffect("Target"),
        provideContract(),
        Effect.either
      )
    )

    expect(result._tag).toBe("Left")
  })
})

describe("Contract reserved Validator token", () => {
  it("rejects generic minting and spending", () => {
    const otherContractUTxO: Ledger.UTxO.UTxO = {
      ref: Ledger.UTxORef.make(txHash, 3),
      output: {
        address: contractAddress,
        assets: { [validatorAsset]: 1n }
      }
    }

    const mintResult = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.mintEffect({ [validatorAsset]: 1n }),
        provideContract(),
        Effect.either
      )
    )
    const spendResult = Effect.runSync(
      TxBuilder.start.pipe(
        Contract.callEndpointEffect("Admin"),
        Contract.spendEffect(otherContractUTxO),
        provideContract(),
        Effect.either
      )
    )

    expect(mintResult._tag).toBe("Left")
    expect(spendResult._tag).toBe("Left")
  })
})
