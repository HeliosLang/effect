import { describe, expect, it } from "bun:test"
import { Option, Result, Schema } from "effect"
import * as Data from "./Cardano/Uplc/Data.js"
import { InputValue } from "./Cardano/ZK.js"

describe("Effect 4 schema migration", () => {
  it("round trips Plutus options through constructor data", () => {
    const schema = Data.Option(Data.Int)
    for (const value of [Option.none<number>(), Option.some(42)]) {
      const encoded = Schema.encodeSync(schema)(value)
      expect(Schema.decodeUnknownSync(schema)(encoded)).toEqual(value)
    }
  })

  it("validates JSON integers without throwing defects", () => {
    expect(Schema.decodeUnknownSync(Data.IntDataFromJSON)({ int: 42 })).toEqual(
      { int: 42n }
    )
    for (const int of [0.5, NaN, Infinity]) {
      expect(
        Result.isFailure(
          Schema.decodeUnknownResult(Data.IntDataFromJSON)({ int })
        )
      ).toBe(true)
    }
  })

  it("round trips nested prover input values", () => {
    const value = [42n, true, new Uint8Array([0, 255]), [7n]]
    const encoded = Schema.encodeSync(InputValue)(value)
    expect(encoded).toEqual(["42", true, "00ff", ["7"]])
    expect(Schema.decodeUnknownSync(InputValue)(encoded)).toEqual(value)
  })
})
