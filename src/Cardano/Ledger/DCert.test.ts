import { describe, expect, it } from "bun:test"
import { Result, Schema } from "effect"
import { Bytes } from "../../Codecs/index.js"
import * as Data from "../Uplc/Data.js"
import * as Credential from "./Credential.js"
import * as DCert from "./DCert.js"
import * as DRep from "./DRep.js"
import type { ValidatorHash } from "./ValidatorHash.js"

const validatorHash = "11".repeat(28) as ValidatorHash
const credential = Credential.makeValidator(validatorHash)

describe("Conway certificates", () => {
  it("encodes and decodes the AlwaysAbstain DRep", () => {
    expect(Bytes.toHex(DRep.encode(DRep.alwaysAbstain))).toBe("8102")
    expect(DRep.decode("8102")).toEqual(Result.succeed(DRep.alwaysAbstain))
  })

  it("encodes combined vote registration using certificate tag 12", () => {
    const certificate: DCert.DCert = {
      _tag: "RegistrationAndVoteDelegation",
      credential,
      drep: DRep.alwaysAbstain,
      deposit: 2_000_000n
    }
    const encoded = Bytes.toHex(DCert.encode(certificate))

    expect(encoded).toBe(`840c8201581c${validatorHash}81021a001e8480`)
    expect(DCert.decode(encoded)).toEqual(Result.succeed(certificate))
  })

  it("uses the canonical Plutus V3 constructors", () => {
    const registration: DCert.DCert = {
      _tag: "RegistrationAndVoteDelegation",
      credential,
      drep: DRep.alwaysAbstain,
      deposit: 2_000_000n
    }
    const deregistration: DCert.DCert = {
      _tag: "Deregistration",
      credential
    }

    expect(Schema.encodeSync(DCert.FromUplcDataV3)(registration)).toEqual(
      Data.makeConstrData(3, [
        Schema.encodeSync(Credential.FromUplcData)(credential),
        Data.makeConstrData(1, [Data.makeConstrData(1, [])]),
        Data.makeIntData(2_000_000n)
      ])
    )
    expect(Schema.encodeSync(DCert.FromUplcDataV3)(deregistration)).toEqual(
      Data.makeConstrData(1, [
        Schema.encodeSync(Credential.FromUplcData)(credential),
        Data.makeConstrData(1, [])
      ])
    )
  })
})
