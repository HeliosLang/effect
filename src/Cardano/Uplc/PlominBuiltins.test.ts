import { describe, expect, it } from "bun:test"
import { Either, Encoding } from "effect"
import * as Builtins from "./Builtins.js"
import type { Value as CekValue } from "./Cek.js"
import type * as Value from "./Value.js"

function constValue(value: Value.Value): CekValue {
  return { _tag: "Const", value }
}

function callBuiltin(
  builtin: Builtins.Builtin,
  args: readonly Value.Value[]
): Either.Either<CekValue, unknown> {
  return builtin.call(args.map(constValue), {} as never)
}

function callConst(
  builtin: Builtins.Builtin,
  args: readonly Value.Value[]
): Value.Value {
  const result = Either.getOrThrow(callBuiltin(builtin, args))

  if (result._tag != "Const") {
    throw new Error(`expected '${builtin.name}' to return a constant`)
  }

  return result.value
}

function callBytes(
  builtin: Builtins.Builtin,
  args: readonly Value.Value[]
): Uint8Array {
  const result = callConst(builtin, args)

  if (!(result instanceof Uint8Array)) {
    throw new Error(`expected '${builtin.name}' to return bytes`)
  }

  return result
}

describe("UPLC builtins 71-74", () => {
  it("hashes empty bytes with Keccak-256", () => {
    expect(
      Encoding.encodeHex(callBytes(Builtins.keccak_256V3, [new Uint8Array()]))
    ).toBe("c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470")
  })

  it("hashes empty bytes with Blake2b-224", () => {
    expect(
      Encoding.encodeHex(
        callBytes(Builtins.blake2b_224V3, [new Uint8Array()])
      )
    ).toBe("836cc68931c2e4e3e838602eca1902591d216837bafddfe6f0c8cb07")
  })

  it("encodes unsigned integers in both byte orders", () => {
    expect(
      callBytes(Builtins.integerToByteStringV3, [true, 5n, 0x123456n])
    ).toEqual(Uint8Array.of(0, 0, 0x12, 0x34, 0x56))
    expect(
      callBytes(Builtins.integerToByteStringV3, [false, 5n, 0x123456n])
    ).toEqual(Uint8Array.of(0x56, 0x34, 0x12, 0, 0))
    expect(
      callBytes(Builtins.integerToByteStringV3, [true, 0n, 0x123456n])
    ).toEqual(Uint8Array.of(0x12, 0x34, 0x56))
  })

  it("pads bounded zero and leaves unbounded zero empty", () => {
    expect(
      callBytes(Builtins.integerToByteStringV3, [true, 0n, 0n])
    ).toHaveLength(0)
    expect(
      callBytes(Builtins.integerToByteStringV3, [false, 8192n, 0n])
    ).toEqual(new Uint8Array(8192))
  })

  it("accepts the maximum width and input", () => {
    const maximum = (1n << 65536n) - 1n
    expect(
      callBytes(Builtins.integerToByteStringV3, [true, 8192n, maximum])
    ).toHaveLength(8192)
  })

  it("rejects invalid widths, values, and insufficient widths", () => {
    for (const args of [
      [true, -1n, 1n] as const,
      [true, 8193n, 1n] as const,
      [true, 0n, -1n] as const,
      [true, 1n, 256n] as const,
      [true, 0n, 1n << 65536n] as const
    ]) {
      expect(
        Either.isLeft(callBuiltin(Builtins.integerToByteStringV3, args))
      ).toBeTrue()
    }
  })

  it("decodes both byte orders, including empty bytes", () => {
    expect(
      callConst(Builtins.byteStringToIntegerV3, [
        true,
        Uint8Array.of(0x12, 0x34, 0x56)
      ])
    ).toBe(0x123456n)
    expect(
      callConst(Builtins.byteStringToIntegerV3, [
        false,
        Uint8Array.of(0x56, 0x34, 0x12)
      ])
    ).toBe(0x123456n)
    expect(
      callConst(Builtins.byteStringToIntegerV3, [true, new Uint8Array()])
    ).toBe(0n)
  })
})
