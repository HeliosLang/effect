import { describe, expect, it } from "bun:test"
import { Result } from "effect"
import * as Builtins from "./Builtins.js"
import * as Cost from "./Cost.js"
import * as Term from "./Term.js"
import * as Type from "./Type.js"
import * as Value from "./Value.js"

const bytes = (...values: number[]) => Uint8Array.from(values)

function assetValue(entries: readonly Value.AssetValuePolicy[]) {
  return Result.getOrThrow(Value.makeAssetValue(entries))
}

describe("Van Rossem UPLC types", () => {
  it("uses the stable Array and Value universe tags", () => {
    expect(String(Type.Array(Type.Int))).toBe(
      "0111" + "1" + "1100" + "1" + "0000"
    )
    expect(String(Type.Value)).toBe("1101")
    expect(Type.toString(Type.Array(Type.Bool))).toBe("(array bool)")
    expect(Type.toString(Type.Value)).toBe("value")
  })

  it("uses stable builtin IDs while leaving unsupported IDs empty", () => {
    expect(Builtins.V3[71]?.name).toBe("keccak_256")
    expect(Builtins.V3[72]?.name).toBe("blake2b_224")
    expect(Builtins.V3[73]?.name).toBe("integerToByteString")
    expect(Builtins.V3[74]?.name).toBe("byteStringToInteger")
    expect(Builtins.V3[75]).toBeUndefined()
    expect(Builtins.V3[89]?.name).toBe("lengthOfArray")
    expect(Builtins.V3[90]?.name).toBe("listToArray")
    expect(Builtins.V3[91]?.name).toBe("indexArray")
    expect(Builtins.V3[92]?.name).toBe("bls12_381_G1_multiScalarMul")
    expect(Builtins.V3[93]?.name).toBe("bls12_381_G2_multiScalarMul")
    expect(Builtins.V3[94]?.name).toBe("insertCoin")
    expect(Builtins.V3[100]?.name).toBe("scaleValue")
    expect(Cost.PARAMS_V3_VAN_ROSSEM).toHaveLength(350)
  })
})

describe("UPLC Array constants", () => {
  it("roundtrips non-empty and empty arrays through Flat", () => {
    const values: Value.Array[] = [
      Result.getOrThrow(Value.makeArray(Type.Int, [1n, 2n, 3n])),
      Result.getOrThrow(Value.makeArray(Type.Unit, []))
    ]

    for (const value of values) {
      const term: Term.Const = { _tag: "Const", value }
      expect(Term.decodeRoot(Term.encodeRoot("1.1.0", term))).toEqual(
        Result.succeed(term)
      )
    }
  })

  it("rejects heterogeneous items", () => {
    expect(Result.isFailure(Value.makeArray(Type.Int, [1n, true]))).toBeTrue()
  })
})

describe("UPLC Value constants", () => {
  it("roundtrips a canonical nested value through Flat", () => {
    const value = assetValue([
      {
        policy: bytes(),
        tokens: [
          { name: bytes(), quantity: 123n },
          { name: bytes(0xbb), quantity: 50_000n }
        ]
      },
      {
        policy: bytes(0xff, 0xff),
        tokens: [
          { name: bytes(0xaa), quantity: -10n },
          { name: bytes(0xbb), quantity: 20n }
        ]
      }
    ])
    const term: Term.Const = { _tag: "Const", value }

    expect(Term.decodeRoot(Term.encodeRoot("1.1.0", term))).toEqual(
      Result.succeed(term)
    )
    expect(Value.toType(value)).toBe(Type.Value)
    expect(value.totalSize).toBe(4)
    expect(value.maxInnerSize).toBe(2)
    expect(value.negativeAmounts).toBe(1)
  })

  const invalidCases: [string, readonly Value.AssetValuePolicy[]][] = [
    [
      "policy longer than 32 bytes",
      [
        {
          policy: new Uint8Array(33),
          tokens: [{ name: bytes(), quantity: 1n }]
        }
      ]
    ],
    [
      "token longer than 32 bytes",
      [
        {
          policy: bytes(),
          tokens: [{ name: new Uint8Array(33), quantity: 1n }]
        }
      ]
    ],
    [
      "unordered policies",
      [
        { policy: bytes(2), tokens: [{ name: bytes(), quantity: 1n }] },
        { policy: bytes(1), tokens: [{ name: bytes(), quantity: 1n }] }
      ]
    ],
    [
      "duplicate policies",
      [
        { policy: bytes(1), tokens: [{ name: bytes(), quantity: 1n }] },
        { policy: bytes(1), tokens: [{ name: bytes(1), quantity: 1n }] }
      ]
    ],
    ["empty token map", [{ policy: bytes(), tokens: [] }]],
    [
      "unordered tokens",
      [
        {
          policy: bytes(),
          tokens: [
            { name: bytes(2), quantity: 1n },
            { name: bytes(1), quantity: 1n }
          ]
        }
      ]
    ],
    [
      "duplicate tokens",
      [
        {
          policy: bytes(),
          tokens: [
            { name: bytes(1), quantity: 1n },
            { name: bytes(1), quantity: 2n }
          ]
        }
      ]
    ],
    [
      "zero quantity",
      [{ policy: bytes(), tokens: [{ name: bytes(), quantity: 0n }] }]
    ],
    [
      "quantity overflow",
      [
        {
          policy: bytes(),
          tokens: [{ name: bytes(), quantity: Value.MAX_ASSET_QUANTITY + 1n }]
        }
      ]
    ],
    [
      "quantity underflow",
      [
        {
          policy: bytes(),
          tokens: [{ name: bytes(), quantity: Value.MIN_ASSET_QUANTITY - 1n }]
        }
      ]
    ]
  ]

  for (const [description, entries] of invalidCases) {
    it(`rejects ${description}`, () => {
      expect(Result.isFailure(Value.makeAssetValue(entries))).toBeTrue()
    })
  }

  it("accepts maximum key lengths and signed 128-bit quantities", () => {
    expect(
      Result.isSuccess(
        Value.makeAssetValue([
          {
            policy: new Uint8Array(32),
            tokens: [
              { name: new Uint8Array(31), quantity: Value.MIN_ASSET_QUANTITY },
              {
                name: new Uint8Array(32).fill(1),
                quantity: Value.MAX_ASSET_QUANTITY
              }
            ]
          }
        ])
      )
    ).toBeTrue()
  })
})

describe("UPLC Value operations", () => {
  const original = assetValue([
    {
      policy: bytes(1),
      tokens: [
        { name: bytes(1), quantity: 5n },
        { name: bytes(2), quantity: 7n }
      ]
    }
  ])

  it("inserts, replaces, deletes, and looks up coins", () => {
    const inserted = Result.getOrThrow(
      Value.insertCoin(bytes(2), bytes(1), 9n, original)
    )
    const replaced = Result.getOrThrow(
      Value.insertCoin(bytes(1), bytes(1), 11n, inserted)
    )
    const deleted = Result.getOrThrow(
      Value.insertCoin(bytes(1), bytes(2), 0n, replaced)
    )

    expect(Value.lookupCoin(bytes(2), bytes(1), deleted)).toBe(9n)
    expect(Value.lookupCoin(bytes(1), bytes(1), deleted)).toBe(11n)
    expect(Value.lookupCoin(bytes(1), bytes(2), deleted)).toBe(0n)
    expect(Value.lookupCoin(new Uint8Array(33), bytes(), deleted)).toBe(0n)
  })

  it("allows overlong deletion keys but rejects overlong insertion keys", () => {
    expect(
      Result.isSuccess(
        Value.insertCoin(new Uint8Array(33), bytes(), 0n, original)
      )
    ).toBeTrue()
    expect(
      Result.isFailure(
        Value.insertCoin(new Uint8Array(33), bytes(), 1n, original)
      )
    ).toBeTrue()
  })

  it("normalizes union results and checks signed-128 overflow", () => {
    const inverse = assetValue([
      {
        policy: bytes(1),
        tokens: [
          { name: bytes(1), quantity: -5n },
          { name: bytes(2), quantity: 2n }
        ]
      }
    ])
    const result = Result.getOrThrow(Value.unionAssetValues(original, inverse))

    expect(result.totalSize).toBe(1)
    expect(Value.lookupCoin(bytes(1), bytes(2), result)).toBe(9n)
    expect(
      Result.isFailure(
        Value.unionAssetValues(
          assetValue([
            {
              policy: bytes(),
              tokens: [{ name: bytes(), quantity: Value.MAX_ASSET_QUANTITY }]
            }
          ]),
          assetValue([
            { policy: bytes(), tokens: [{ name: bytes(), quantity: 1n }] }
          ])
        )
      )
    ).toBeTrue()
  })

  it("uses container-first containment and rejects negative values", () => {
    const subset = assetValue([
      {
        policy: bytes(1),
        tokens: [{ name: bytes(1), quantity: 4n }]
      }
    ])
    const negative = assetValue([
      {
        policy: bytes(1),
        tokens: [{ name: bytes(1), quantity: -1n }]
      }
    ])

    expect(Value.assetValueContains(original, subset)).toEqual(
      Result.succeed(true)
    )
    expect(Value.assetValueContains(subset, original)).toEqual(
      Result.succeed(false)
    )
    expect(
      Result.isFailure(Value.assetValueContains(original, negative))
    ).toBeTrue()
  })

  it("roundtrips Data strictly and counts Data nodes", () => {
    const data = Result.getOrThrow(Value.assetValueToData(original))
    expect(Value.assetValueFromData(data)).toEqual(Result.succeed(original))
    expect(Value.dataNodeCount(data)).toBe(7)

    expect(
      Result.isFailure(
        Value.assetValueFromData({
          map: [
            {
              k: { bytes: bytes(2) },
              v: { map: [{ k: { bytes: bytes() }, v: { int: 1n } }] }
            },
            {
              k: { bytes: bytes(1) },
              v: { map: [{ k: { bytes: bytes() }, v: { int: 1n } }] }
            }
          ]
        })
      )
    ).toBeTrue()
  })

  it("scales, empties on zero, and rejects overflow", () => {
    expect(Result.getOrThrow(Value.scaleAssetValue(0n, original))).toEqual(
      Value.emptyAssetValue
    )
    expect(
      Value.lookupCoin(
        bytes(1),
        bytes(1),
        Result.getOrThrow(Value.scaleAssetValue(-2n, original))
      )
    ).toBe(-10n)
    expect(
      Result.isFailure(
        Value.scaleAssetValue(
          2n,
          assetValue([
            {
              policy: bytes(),
              tokens: [{ name: bytes(), quantity: Value.MAX_ASSET_QUANTITY }]
            }
          ])
        )
      )
    ).toBeTrue()
  })
})
