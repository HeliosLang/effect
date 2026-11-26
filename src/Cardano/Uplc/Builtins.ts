import { Data, Result } from "effect"
import { EncodingError } from "effect/encoding"
import * as BigEndian from "../../Codecs/BigEndian.js"
import * as Bytes from "../../Codecs/Bytes.js"
import * as LittleEndian from "../../Codecs/LittleEndian.js"
import * as Utf8 from "../../Codecs/Utf8.js"
import * as Crypto from "../../Crypto/index.js"
import type { Value as CekValue, MachineContext } from "./Cek.js"
import * as Cost from "./Cost.js"
import { toString as dataToString, encode as encodeData } from "./Data.js"
import * as Type from "./Type.js"
import * as Value from "./Value.js"

export class WrongArgType extends Data.TaggedError(
  "Uplc.Builtins.WrongArgType"
)<{ message: string }> {
  constructor(argIndex: number, expected: string, actual: string) {
    super({
      message: `expected ${expected} for arg ${argIndex + 1}, got ${actual}`
    })
  }
}

export class DivisionByZero extends Data.TaggedError(
  "Uplc.Builtins.DivisionByZero"
)<{ message: string }> {
  constructor(fnName: string) {
    super({ message: `division by 0 in ${fnName}` })
  }
}

export class OutOfRange extends Data.TaggedError("Uplc.Builtins.OutOfRange")<{
  message: string
}> {
  constructor(containerSize: number, index: number) {
    super({
      message: `index out of range (container has ${containerSize}, but tried to index item ${index})`
    })
  }
}

export class InvalidLength extends Data.TaggedError(
  "Uplc.Builtin.InvalidLength"
)<{ message: string }> {
  constructor(
    fnName: string,
    argName: string,
    expected: number,
    actual: number
  ) {
    super({
      message: `expected arg '${argName}' of '${fnName}' to be ${expected} long, but got ${actual} long`
    })
  }
}

export class InvalidArgument extends Data.TaggedError(
  "Uplc.Builtins.InvalidArgument"
)<{ message: string }> {}

export type Builtin = {
  name: string
  cpuModel: Cost.Function
  memModel: Cost.Function
  forceCount: number
  nArgs: number
  argSizes?: ((args: readonly CekValue[]) => number[]) | undefined
  call(
    args: CekValue[],
    ctx: MachineContext
  ): Result.Result<
    CekValue,
    | WrongArgType
    | DivisionByZero
    | OutOfRange
    | InvalidLength
    | InvalidArgument
    | Value.AssetValueError
    | EncodingError.EncodingError
  >
}

export const addIntegerV1: Builtin = {
  name: "addInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(0, 1)(Cost.Max),
  memModel: Cost.Linear(2, 3)(Cost.Max),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a + b }))
    )
  }
}

export const subtractIntegerV1: Builtin = {
  name: "subtractInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(145, 146)(Cost.Max),
  memModel: Cost.Linear(147, 148)(Cost.Max),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a - b }))
    )
  }
}

export const subtractIntegerV2: Builtin = {
  ...subtractIntegerV1,
  cpuModel: Cost.Linear(149, 150)(Cost.Max),
  memModel: Cost.Linear(151, 152)(Cost.Max)
}

export const subtractIntegerV3: Builtin = {
  ...subtractIntegerV1,
  cpuModel: Cost.Linear(167, 168)(Cost.Max),
  memModel: Cost.Linear(169, 170)(Cost.Max)
}

export const multiplyIntegerV1: Builtin = {
  name: "multiplyInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(115, 116)(Cost.Sum),
  memModel: Cost.Linear(117, 118)(Cost.Sum),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a * b }))
    )
  }
}

export const multiplyIntegerV2: Builtin = {
  ...multiplyIntegerV1,
  cpuModel: Cost.Linear(115, 116)(Cost.Prod),
  memModel: Cost.Linear(117, 118)(Cost.Sum)
}

export const multiplyIntegerV3: Builtin = {
  ...multiplyIntegerV1,
  cpuModel: Cost.Linear(124, 125)(Cost.Sum),
  memModel: Cost.Linear(126, 127)(Cost.Sum)
}

export const divideIntegerV1: Builtin = {
  name: "divideInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.ConstantBelowDiag(49)(Cost.Linear(50, 51)(Cost.Prod)),
  memModel: Cost.AtLeast(53)(Cost.Diff),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.flatMap(([a, b]) => evalDivide(a, b)),
      Result.map((value) => ({ _tag: "Const", value }))
    )
  }
}

export function evalDivide(
  x: bigint,
  y: bigint
): Result.Result<bigint, DivisionByZero> {
  if (y === 0n) {
    return Result.fail(new DivisionByZero("divideInteger"))
  }

  // correctly truncate
  return Result.succeed(x / y - (x % y != 0n && x < 0n != y < 0n ? 1n : 0n))
}

export const divideIntegerV3: Builtin = {
  ...divideIntegerV1,
  cpuModel: Cost.ConstantBelowDiag(49)(
    Cost.AtLeast(56)(
      Cost.QuadXY({ c00: 50, c01: 51, c02: 52, c10: 53, c11: 54, c20: 55 })
    )
  ),
  memModel: Cost.AtLeast(58)(Cost.Diff)
}

export const quotientIntegerV1: Builtin = {
  name: "quotientInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.ConstantBelowDiag(121)(Cost.Linear(122, 123)(Cost.Prod)),
  memModel: Cost.AtLeast(125)(Cost.Diff),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.flatMap(([a, b]) => evalQuotient(a, b)),
      Result.map((value) => ({ _tag: "Const", value }))
    )
  }
}

export function evalQuotient(
  x: bigint,
  y: bigint
): Result.Result<bigint, DivisionByZero> {
  if (y === 0n) {
    return Result.fail(new DivisionByZero("quotientInteger"))
  }

  return Result.succeed(x / y)
}

export const quotientIntegerV3: Builtin = {
  ...quotientIntegerV1,
  cpuModel: Cost.ConstantBelowDiag(130)(
    Cost.AtLeast(137)(
      Cost.QuadXY({
        c00: 131,
        c01: 132,
        c02: 133,
        c10: 134,
        c11: 135,
        c20: 136
      })
    )
  ),
  memModel: Cost.AtLeast(139)(Cost.Diff)
}

export const remainderIntegerV1: Builtin = {
  name: "remainderInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.ConstantBelowDiag(127)(Cost.Linear(128, 129)(Cost.Prod)),
  memModel: Cost.AtLeast(131)(Cost.Diff),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.flatMap(([a, b]) => evalRemainder(a, b)),
      Result.map((value) => ({ _tag: "Const", value }))
    )
  }
}

export function evalRemainder(
  x: bigint,
  y: bigint
): Result.Result<bigint, DivisionByZero> {
  if (y === 0n) {
    return Result.fail(new DivisionByZero("remainderInteger"))
  }

  return Result.succeed(x % y)
}

export const remainderIntegerV3: Builtin = {
  ...remainderIntegerV1,
  cpuModel: Cost.ConstantBelowDiag(141)(
    Cost.AtLeast(148)(
      Cost.QuadXY({
        c00: 142,
        c01: 143,
        c02: 144,
        c10: 145,
        c11: 146,
        c20: 147
      })
    )
  ),
  memModel: Cost.Linear(149, 150)(Cost.Second)
}

export const modIntegerV1: Builtin = {
  name: "modInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.ConstantBelowDiag(109)(Cost.Linear(110, 111)(Cost.Prod)),
  memModel: Cost.AtLeast(113)(Cost.Diff),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.flatMap(([a, b]) => evalMod(a, b)),
      Result.map((value) => ({ _tag: "Const", value }))
    )
  }
}

export function evalMod(
  x: bigint,
  y: bigint
): Result.Result<bigint, DivisionByZero> {
  if (y === 0n) {
    return Result.fail(new DivisionByZero("modInteger"))
  }

  const m = x % y

  if (y > 0 && m < 0) {
    return Result.succeed(m + y)
  } else if (y < 0 && m > 0) {
    return Result.succeed(m + y)
  } else {
    return Result.succeed(m)
  }
}

export const modIntegerV3: Builtin = {
  ...modIntegerV1,
  cpuModel: Cost.ConstantBelowDiag(114)(
    Cost.AtLeast(121)(
      Cost.QuadXY({
        c00: 115,
        c01: 116,
        c02: 117,
        c10: 118,
        c11: 119,
        c20: 120
      })
    )
  ),
  memModel: Cost.Linear(122, 123)(Cost.Second)
}

export const equalsIntegerV1: Builtin = {
  name: "equalsInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(66, 67)(Cost.Min),
  memModel: Cost.Constant(68),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a === b }))
    )
  }
}

export const equalsIntegerV3: Builtin = {
  ...equalsIntegerV1,
  cpuModel: Cost.Linear(71, 72)(Cost.Min),
  memModel: Cost.Constant(73)
}

export const lessThanIntegerV1: Builtin = {
  name: "lessThanInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(94, 95)(Cost.Min),
  memModel: Cost.Constant(96),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a < b }))
    )
  }
}

export const lessThanIntegerV3: Builtin = {
  ...lessThanIntegerV1,
  cpuModel: Cost.Linear(99, 100)(Cost.Min),
  memModel: Cost.Constant(101)
}

export const lessThanEqualsIntegerV1: Builtin = {
  name: "lessThanEqualsInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(91, 92)(Cost.Min),
  memModel: Cost.Constant(93),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectInteger(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a <= b }))
    )
  }
}

export const lessThanEqualsIntegerV3: Builtin = {
  ...lessThanEqualsIntegerV1,
  cpuModel: Cost.Linear(96, 97)(Cost.Min),
  memModel: Cost.Constant(98)
}

export const appendByteStringV1: Builtin = {
  name: "appendByteString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(4, 5)(Cost.Sum),
  memModel: Cost.Linear(6, 7)(Cost.Sum),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectBytes(a, 0), expectBytes(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: Bytes.concat(a, b) }))
    )
  }
}

export const consByteStringV1: Builtin = {
  name: "consByteString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(39, 40)(Cost.Second),
  memModel: Cost.Linear(41, 42)(Cost.Sum),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectInteger(a, 0), expectBytes(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: Bytes.concat([Number(a % 256n)], b)
      }))
    )
  }
}

export const sliceByteStringV1: Builtin = {
  name: "sliceByteString",
  forceCount: 0,
  nArgs: 3,
  cpuModel: Cost.Linear(139, 140)(Cost.Third),
  memModel: Cost.Linear(141, 142)(Cost.Third),
  call: ([a, b, c]: CekValue[]) => {
    return Result.all([
      expectInteger(a, 0),
      expectInteger(b, 1),
      expectBytes(c, 2)
    ]).pipe(
      Result.map(([a, b, bytes]) => {
        const start = Math.max(Number(a), 0)
        const end = Math.min(start + Number(b) - 1, bytes.length - 1)
        const value =
          end < start ? new Uint8Array([]) : bytes.slice(start, end + 1)

        return { _tag: "Const", value }
      })
    )
  }
}

export const sliceByteStringV2: Builtin = {
  ...sliceByteStringV1,
  cpuModel: Cost.Linear(143, 144)(Cost.Third),
  memModel: Cost.Linear(145, 146)(Cost.Third)
}

export const sliceByteStringV3: Builtin = {
  ...sliceByteStringV1,
  cpuModel: Cost.Linear(161, 162)(Cost.Third),
  memModel: Cost.Linear(163, 164)(Cost.Third)
}

export const lengthOfByteStringV1: Builtin = {
  name: "lengthOfByteString",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(83),
  memModel: Cost.Constant(84),
  call: ([a]: CekValue[]) => {
    return expectBytes(a, 0).pipe(
      Result.map((a) => ({ _tag: "Const", value: BigInt(a.length) }))
    )
  }
}

export const lengthOfByteStringV3: Builtin = {
  ...lengthOfByteStringV1,
  cpuModel: Cost.Constant(88),
  memModel: Cost.Constant(89)
}

export const indexByteStringV1: Builtin = {
  name: "indexByteString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(81),
  memModel: Cost.Constant(82),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectBytes(a, 0), expectInteger(b, 1)]).pipe(
      Result.flatMap(([bytes, b]) => {
        const i = Number(b)

        return i < 0 || i >= bytes.length
          ? Result.fail(new OutOfRange(bytes.length, i))
          : Result.succeed({ _tag: "Const", value: BigInt(bytes[i]) })
      })
    )
  }
}

export const indexByteStringV3: Builtin = {
  ...indexByteStringV1,
  cpuModel: Cost.Constant(86),
  memModel: Cost.Constant(87)
}

export const equalsByteStringV1: Builtin = {
  name: "equalsByteString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.ConstantOffDiag(59)(Cost.Linear(60, 61)(Cost.First)),
  memModel: Cost.Constant(62),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectBytes(a, 0), expectBytes(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: Bytes.equals(a, b) }))
    )
  }
}

export const equalsByteStringV3: Builtin = {
  ...equalsByteStringV1,
  cpuModel: Cost.ConstantOffDiag(64)(Cost.Linear(65, 66)(Cost.First)),
  memModel: Cost.Constant(67)
}

export const lessThanByteStringV1: Builtin = {
  name: "lessThanByteString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(85, 86)(Cost.Min),
  memModel: Cost.Constant(87),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectBytes(a, 0), expectBytes(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: Bytes.compare(a, b) == -1
      }))
    )
  }
}

export const lessThanByteStringV3: Builtin = {
  ...lessThanByteStringV1,
  cpuModel: Cost.Linear(90, 91)(Cost.Min),
  memModel: Cost.Constant(92)
}

export const lessThanEqualsByteStringV1: Builtin = {
  name: "lessThanEqualsByteString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(88, 89)(Cost.Min),
  memModel: Cost.Constant(90),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectBytes(a, 0), expectBytes(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: Bytes.compare(a, b) <= 0
      }))
    )
  }
}

export const lessThanEqualsByteStringV3: Builtin = {
  ...lessThanEqualsByteStringV1,
  cpuModel: Cost.Linear(90, 91)(Cost.Min),
  memModel: Cost.Constant(92)
}

export const sha2_256V1: Builtin = {
  name: "sha2_256",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(133, 134)(Cost.First),
  memModel: Cost.Constant(135),
  call: ([a]: CekValue[]) => {
    return expectBytes(a, 0).pipe(
      Result.map((a) => ({ _tag: "Const", value: Crypto.Sha2_256.hashSync(a) }))
    )
  }
}

export const sha2_256V2: Builtin = {
  ...sha2_256V1,
  cpuModel: Cost.Linear(137, 138)(Cost.First),
  memModel: Cost.Constant(139)
}

export const sha2_256V3: Builtin = {
  ...sha2_256V1,
  cpuModel: Cost.Linear(155, 156)(Cost.First),
  memModel: Cost.Constant(157)
}

export const sha3_256V1: Builtin = {
  name: "sha3_256",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(136, 137)(Cost.First),
  memModel: Cost.Constant(138),
  call: ([a]: CekValue[]) => {
    return expectBytes(a, 0).pipe(
      Result.map((a) => ({ _tag: "Const", value: Crypto.Sha3_256.hashSync(a) }))
    )
  }
}

export const sha3_256V2: Builtin = {
  ...sha3_256V1,
  cpuModel: Cost.Linear(140, 141)(Cost.First),
  memModel: Cost.Constant(142)
}

export const sha3_256V3: Builtin = {
  ...sha3_256V1,
  cpuModel: Cost.Linear(158, 159)(Cost.First),
  memModel: Cost.Constant(160)
}

export const blake2b_256V1: Builtin = {
  name: "blake2b_256",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(14, 15)(Cost.First),
  memModel: Cost.Constant(16),
  call: ([a]: CekValue[]) => {
    return expectBytes(a, 0).pipe(
      Result.map((a) => ({ _tag: "Const", value: Crypto.Blake2b.hashSync(a) }))
    )
  }
}

export const keccak_256V3: Builtin = {
  name: "keccak_256",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(235, 236)(Cost.First),
  memModel: Cost.Constant(237),
  call: ([a]) =>
    expectBytes(a, 0).pipe(
      Result.map((a) => ({
        _tag: "Const",
        value: Crypto.Keccak.hashSync(a)
      }))
    )
}

export const blake2b_224V3: Builtin = {
  name: "blake2b_224",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(238, 239)(Cost.First),
  memModel: Cost.Constant(240),
  call: ([a]) =>
    expectBytes(a, 0).pipe(
      Result.map((a) => ({
        _tag: "Const",
        value: Crypto.Blake2b.hashSync(a, 28)
      }))
    )
}

export const verifyEd25519SignatureV1: Builtin = {
  name: "verifyEd25519Signature",
  forceCount: 0,
  nArgs: 3,
  cpuModel: Cost.Linear(163, 164)(Cost.Third),
  memModel: Cost.Constant(165),
  call: ([pk, message, signature]: CekValue[]) => {
    return Result.all([
      expectBytes(pk, 0),
      expectBytes(message, 1),
      expectBytes(signature, 2)
    ]).pipe(
      Result.flatMap(([pk, message, signature]) => {
        if (pk.length != 32) {
          return Result.fail(
            new InvalidLength(
              "verifyEd25519Signature",
              "publicKey",
              32,
              pk.length
            )
          )
        }

        if (signature.length != 64) {
          return Result.fail(
            new InvalidLength(
              "verifyEd25519Signature",
              "signature",
              64,
              signature.length
            )
          )
        }

        return Result.succeed({
          _tag: "Const",
          value: Result.getOrThrow(
            Crypto.Ed25519.verify(signature, message, pk)
          )
        })
      })
    )
  }
}

export const verifyEd25519SignatureV2: Builtin = {
  ...verifyEd25519SignatureV1,
  cpuModel: Cost.Linear(169, 170)(Cost.Second),
  memModel: Cost.Constant(171)
}

export const verifyEd25519SignatureV3: Builtin = {
  ...verifyEd25519SignatureV1,
  cpuModel: Cost.Linear(187, 188)(Cost.Third),
  memModel: Cost.Constant(189)
}

export const appendStringV1: Builtin = {
  name: "appendString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(8, 9)(Cost.Sum),
  memModel: Cost.Linear(10, 11)(Cost.Sum),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectString(a, 0), expectString(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a + b }))
    )
  }
}

export const equalsStringV1: Builtin = {
  name: "equalsString",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.ConstantOffDiag(69)(Cost.Linear(70, 71)(Cost.First)),
  memModel: Cost.Constant(72),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectString(a, 0), expectString(b, 1)]).pipe(
      Result.map(([a, b]) => ({ _tag: "Const", value: a === b }))
    )
  }
}

export const equalsStringV3: Builtin = {
  ...equalsStringV1,
  cpuModel: Cost.ConstantOffDiag(74)(Cost.Linear(75, 76)(Cost.First)),
  memModel: Cost.Constant(77)
}

export const encodeUtf8V1: Builtin = {
  name: "encodeUtf8",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(55, 56)(Cost.First),
  memModel: Cost.Linear(57, 58)(Cost.First),
  call: ([a]: CekValue[]) => {
    return expectString(a, 0).pipe(
      Result.map((a) => ({ _tag: "Const", value: Utf8.encode(a) }))
    )
  }
}

export const encodeUtf8V3: Builtin = {
  ...encodeUtf8V1,
  cpuModel: Cost.Linear(60, 61)(Cost.First),
  memModel: Cost.Linear(62, 63)(Cost.First)
}

export const decodeUtf8V1: Builtin = {
  name: "decodeUtf8",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(45, 46)(Cost.First),
  memModel: Cost.Linear(47, 48)(Cost.First),
  call: ([a]: CekValue[]) => {
    return expectBytes(a, 0).pipe(
      Result.flatMap((a) => Utf8.decode(a)),
      Result.map((s) => ({ _tag: "Const", value: s }))
    )
  }
}

export const ifThenElseV1: Builtin = {
  name: "ifThenElse",
  forceCount: 1,
  nArgs: 3,
  cpuModel: Cost.Constant(79),
  memModel: Cost.Constant(80),
  call: ([cond, a, b]: CekValue[]) => {
    if (a === undefined) {
      throw new Error("a is undefined in ifThenElse()")
    }

    if (b === undefined) {
      throw new Error("b is undefined in ifThenElse()")
    }

    return expectBool(cond, 0).pipe(Result.map((cond) => (cond ? a : b)))
  }
}

export const ifThenElseV3: Builtin = {
  ...ifThenElseV1,
  cpuModel: Cost.Constant(84),
  memModel: Cost.Constant(85)
}

export const chooseUnitV1: Builtin = {
  name: "chooseUnit",
  forceCount: 1,
  nArgs: 2,
  cpuModel: Cost.Constant(37),
  memModel: Cost.Constant(38),
  call: ([a, b]: CekValue[]) => {
    if (b === undefined) {
      throw new Error("b is undefined in chooseUnit()")
    }

    return expectUnit(a, 0).pipe(Result.map(() => b))
  }
}

export const traceV1: Builtin = {
  name: "trace",
  forceCount: 1,
  nArgs: 2,
  cpuModel: Cost.Constant(151),
  memModel: Cost.Constant(152),
  call: ([message, after]: CekValue[], ctx: MachineContext) => {
    if (after === undefined) {
      throw new Error("after is undefined in trace()")
    }

    return expectString(message, 0).pipe(
      Result.map((message) => {
        ctx.print(message)
        return after
      })
    )
  }
}

export const traceV2: Builtin = {
  ...traceV1,
  cpuModel: Cost.Constant(155),
  memModel: Cost.Constant(156)
}

export const traceV3: Builtin = {
  ...traceV1,
  cpuModel: Cost.Constant(173),
  memModel: Cost.Constant(174)
}

export const fstPairV1: Builtin = {
  name: "fstPair",
  forceCount: 2,
  nArgs: 1,
  cpuModel: Cost.Constant(73),
  memModel: Cost.Constant(74),
  call: ([a]: CekValue[]) => {
    return expectPair(a, 0).pipe(
      Result.map((a) => ({ _tag: "Const", value: a.first }))
    )
  }
}

export const fstPairV3: Builtin = {
  ...fstPairV1,
  cpuModel: Cost.Constant(78),
  memModel: Cost.Constant(79)
}

export const sndPairV1: Builtin = {
  name: "sndPair",
  forceCount: 2,
  nArgs: 1,
  cpuModel: Cost.Constant(143),
  memModel: Cost.Constant(144),
  call: ([a]: CekValue[]) => {
    return expectPair(a, 0).pipe(
      Result.map((a) => ({ _tag: "Const", value: a.second }))
    )
  }
}

export const sndPairV2: Builtin = {
  ...sndPairV1,
  cpuModel: Cost.Constant(147),
  memModel: Cost.Constant(148)
}

export const sndPairV3: Builtin = {
  ...sndPairV1,
  cpuModel: Cost.Constant(165),
  memModel: Cost.Constant(166)
}

export const chooseListV1: Builtin = {
  name: "chooseList",
  forceCount: 2,
  nArgs: 3,
  cpuModel: Cost.Constant(35),
  memModel: Cost.Constant(36),
  call: ([lst, a, b]: CekValue[]) => {
    if (a === undefined) {
      throw new Error("a is undefined in chooseList()")
    }

    if (b === undefined) {
      throw new Error("b is undefined in chooseList()")
    }

    return expectList(lst, 0).pipe(
      Result.map((lst) => (lst.items.length == 0 ? a : b))
    )
  }
}

export const mkConsV1: Builtin = {
  name: "mkCons",
  forceCount: 1,
  nArgs: 2,
  cpuModel: Cost.Constant(101),
  memModel: Cost.Constant(102),
  call: ([item, list]: CekValue[]) => {
    return Result.all([expectConst(item, 1), expectList(list, 0)]).pipe(
      Result.flatMap(([item, list]) =>
        Value.toType(item) != list.itemType
          ? Result.fail(
              new WrongArgType(
                1,
                Value.describeType(list.itemType),
                Value.describeType(item)
              )
            )
          : Result.succeed({
              _tag: "Const",
              value: {
                itemType: list.itemType,
                items: [item].concat(list.items)
              }
            })
      )
    )
  }
}

export const mkConsV3: Builtin = {
  ...mkConsV1,
  cpuModel: Cost.Constant(106),
  memModel: Cost.Constant(107)
}

export const headListV1: Builtin = {
  name: "headList",
  forceCount: 1,
  nArgs: 1,
  cpuModel: Cost.Constant(75),
  memModel: Cost.Constant(76),
  call: ([l]: CekValue[]) => {
    return expectList(l, 0).pipe(
      Result.flatMap((l) =>
        l.items.length == 0
          ? Result.fail(new OutOfRange(0, 0))
          : Result.succeed({ _tag: "Const", value: l.items[0] })
      )
    )
  }
}

export const headListV3: Builtin = {
  ...headListV1,
  cpuModel: Cost.Constant(80),
  memModel: Cost.Constant(81)
}

export const tailListV1: Builtin = {
  name: "tailList",
  forceCount: 1,
  nArgs: 1,
  cpuModel: Cost.Constant(149),
  memModel: Cost.Constant(150),
  call: ([l]: CekValue[]) => {
    return expectList(l, 0).pipe(
      Result.flatMap((l) =>
        l.items.length == 0
          ? Result.fail(new OutOfRange(0, 0))
          : Result.succeed({
              _tag: "Const",
              value: {
                itemType: l.itemType,
                items: l.items.slice(1)
              }
            })
      )
    )
  }
}

export const tailListV2: Builtin = {
  ...tailListV1,
  cpuModel: Cost.Constant(153),
  memModel: Cost.Constant(154)
}

export const tailListV3: Builtin = {
  ...tailListV1,
  cpuModel: Cost.Constant(171),
  memModel: Cost.Constant(172)
}

export const nullListV1: Builtin = {
  name: "nullList",
  forceCount: 1,
  nArgs: 1,
  cpuModel: Cost.Constant(119),
  memModel: Cost.Constant(120),
  call: ([l]: CekValue[]) => {
    return expectList(l, 0).pipe(
      Result.map((l) => ({ _tag: "Const", value: l.items.length == 0 }))
    )
  }
}

export const nullListV3: Builtin = {
  ...nullListV1,
  cpuModel: Cost.Constant(128),
  memModel: Cost.Constant(129)
}

export const chooseDataV1: Builtin = {
  name: "chooseData",
  forceCount: 1,
  nArgs: 6,
  cpuModel: Cost.Constant(33),
  memModel: Cost.Constant(34),
  call: ([
    cond,
    constrCase,
    mapCase,
    listCase,
    intCase,
    bytesCase
  ]: CekValue[]) => {
    if (constrCase === undefined) {
      throw new Error("constrCase is undefined in chooseData()")
    }

    if (mapCase === undefined) {
      throw new Error("mapCase is undefined in chooseData()")
    }

    if (listCase === undefined) {
      throw new Error("listCase is undefined in chooseData()")
    }

    if (intCase === undefined) {
      throw new Error("intCase is undefined in chooseData()")
    }

    if (bytesCase === undefined) {
      throw new Error("bytesCase is undefined in chooseData()")
    }

    return expectData(cond, 0).pipe(
      Result.map((cond) => {
        if ("fields" in cond.data) {
          return constrCase
        } else if ("map" in cond.data) {
          return mapCase
        } else if ("list" in cond.data) {
          return listCase
        } else if ("int" in cond.data) {
          return intCase
        } else if ("bytes" in cond.data) {
          return bytesCase
        } else {
          // this is a defect
          throw new Error(
            `unexpected data format in chooseData (got: ${cond.data as unknown as any})`
          )
        }
      })
    )
  }
}

export const constrDataV1: Builtin = {
  name: "constrData",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(43),
  memModel: Cost.Constant(44),
  call: ([tag, fields]: CekValue[]) => {
    return Result.all([expectInteger(tag, 0), expectDataList(fields, 1)]).pipe(
      Result.map(([tag, fields]) => ({
        _tag: "Const",
        value: {
          data: {
            constructor: Number(tag),
            fields: fields.items.map((item) => {
              if (!Value.isData(item)) {
                throw new Error("expected only data value fields")
              }

              return item.data
            })
          }
        }
      }))
    )
  }
}

export const mapDataV1: Builtin = {
  name: "mapData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(99),
  memModel: Cost.Constant(100),
  call: ([pairs]: CekValue[]) => {
    return expectDataPairList(pairs, 0).pipe(
      Result.map((pairs) => ({
        _tag: "Const",
        value: {
          data: {
            map: pairs.items.map((pair) => {
              if (!Value.isPair(pair)) {
                // this is a defect
                throw new Error("expected data pair")
              }

              const a = pair.first
              const b = pair.second

              if (!Value.isData(a)) {
                throw new Error("unexpected non-data first entry in pair")
              }

              if (!Value.isData(b)) {
                throw new Error("unexpected non-data second entry in pair")
              }

              return { k: a.data, v: b.data }
            })
          }
        }
      }))
    )
  }
}

export const mapDataV3: Builtin = {
  ...mapDataV1,
  cpuModel: Cost.Constant(104),
  memModel: Cost.Constant(105)
}

export const listDataV1: Builtin = {
  name: "listData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(97),
  memModel: Cost.Constant(98),
  call: ([list]: CekValue[]) => {
    return expectDataList(list, 0).pipe(
      Result.map((list) => ({
        _tag: "Const",
        value: {
          data: {
            list: list.items.map((item) => {
              if (!Value.isData(item)) {
                throw new Error("expected data item")
              }

              return item.data
            })
          }
        }
      }))
    )
  }
}

export const listDataV3: Builtin = {
  ...listDataV1,
  cpuModel: Cost.Constant(102),
  memModel: Cost.Constant(103)
}

export const iDataV1: Builtin = {
  name: "iData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(77),
  memModel: Cost.Constant(78),
  call: ([x]: CekValue[]) => {
    return expectInteger(x, 0).pipe(
      Result.map((x) => ({ _tag: "Const", value: { data: { int: x } } }))
    )
  }
}

export const iDataV3: Builtin = {
  ...iDataV1,
  cpuModel: Cost.Constant(82),
  memModel: Cost.Constant(83)
}

export const bDataV1: Builtin = {
  name: "bData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(12),
  memModel: Cost.Constant(13),
  call: ([b]: CekValue[]) => {
    return expectBytes(b, 0).pipe(
      Result.map((b) => ({ _tag: "Const", value: { data: { bytes: b } } }))
    )
  }
}

export const unConstrDataV1: Builtin = {
  name: "unConstrData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(155),
  memModel: Cost.Constant(156),
  call: ([data]: CekValue[]) => {
    return expectData(data, 0).pipe(
      Result.flatMap((data) =>
        "fields" in data.data
          ? Result.succeed({
              _tag: "Const",
              value: {
                first: BigInt(data.data.constructor),
                second: {
                  itemType: Type.Data,
                  items: data.data.fields.map((d) => ({ data: d }))
                } satisfies Value.Value
              } satisfies Value.Value
            })
          : Result.fail(
              new WrongArgType(
                0,
                "constr data",
                Object.keys(data.data).join("")
              )
            )
      )
    )
  }
}

export const unConstrDataV2: Builtin = {
  ...unConstrDataV1,
  cpuModel: Cost.Constant(159),
  memModel: Cost.Constant(160)
}

export const unConstrDataV3: Builtin = {
  ...unConstrDataV1,
  cpuModel: Cost.Constant(177),
  memModel: Cost.Constant(178)
}

export const unMapDataV1: Builtin = {
  name: "unMapData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(161),
  memModel: Cost.Constant(162),
  call: ([data]: CekValue[]) => {
    return expectData(data, 0).pipe(
      Result.flatMap((data) =>
        "map" in data.data
          ? Result.succeed({
              _tag: "Const",
              value: {
                itemType: Type.Data,
                items: data.data.map.map((d) => ({
                  first: { data: d.k },
                  second: { data: d.v }
                }))
              } satisfies Value.Value
            })
          : Result.fail(
              new WrongArgType(0, "map data", Value.describeType(data))
            )
      )
    )
  }
}

export const unMapDataV2: Builtin = {
  ...unMapDataV1,
  cpuModel: Cost.Constant(165),
  memModel: Cost.Constant(166)
}

export const unMapDataV3: Builtin = {
  ...unMapDataV1,
  cpuModel: Cost.Constant(183),
  memModel: Cost.Constant(184)
}

export const unListDataV1: Builtin = {
  name: "unListData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(159),
  memModel: Cost.Constant(160),
  call: ([data]: CekValue[]) => {
    return expectData(data, 0).pipe(
      Result.flatMap((data) =>
        "list" in data.data
          ? Result.succeed({
              _tag: "Const",
              value: {
                itemType: Type.Data,
                items: data.data.list.map((d) => ({ data: d }))
              } satisfies Value.Value
            })
          : Result.fail(
              new WrongArgType(0, "list data", Value.describeType(data))
            )
      )
    )
  }
}

export const unListDataV2: Builtin = {
  ...unListDataV1,
  cpuModel: Cost.Constant(163),
  memModel: Cost.Constant(164)
}

export const unListDataV3: Builtin = {
  ...unListDataV1,
  cpuModel: Cost.Constant(181),
  memModel: Cost.Constant(182)
}

export const unIDataV1: Builtin = {
  name: "unIData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(157),
  memModel: Cost.Constant(158),
  call: ([data]: CekValue[]) => {
    return expectData(data, 0).pipe(
      Result.flatMap((data) =>
        "int" in data.data
          ? Result.succeed({ _tag: "Const", value: data.data.int })
          : Result.fail(
              new WrongArgType(0, "int data", Value.describeType(data))
            )
      )
    )
  }
}

export const unIDataV2: Builtin = {
  ...unIDataV1,
  cpuModel: Cost.Constant(161),
  memModel: Cost.Constant(162)
}

export const unIDataV3: Builtin = {
  ...unIDataV1,
  cpuModel: Cost.Constant(179),
  memModel: Cost.Constant(180)
}

export const unBDataV1: Builtin = {
  name: "unBData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(153),
  memModel: Cost.Constant(154),
  call: ([data]: CekValue[]) => {
    return expectData(data, 0).pipe(
      Result.flatMap((data) =>
        "bytes" in data.data
          ? Result.succeed({ _tag: "Const", value: data.data.bytes })
          : Result.fail(
              new WrongArgType(0, "byte data", Value.describeType(data))
            )
      )
    )
  }
}

export const unBDataV2: Builtin = {
  ...unBDataV1,
  cpuModel: Cost.Constant(157),
  memModel: Cost.Constant(158)
}

export const unBDataV3: Builtin = {
  ...unBDataV1,
  cpuModel: Cost.Constant(175),
  memModel: Cost.Constant(176)
}

export const equalsDataV1: Builtin = {
  name: "equalsData",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(63, 64)(Cost.Min),
  memModel: Cost.Constant(65),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectData(a, 0), expectData(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: dataToString(a.data) == dataToString(b.data)
      }))
    )
  }
}

export const equalsDataV3: Builtin = {
  ...equalsDataV1,
  cpuModel: Cost.Linear(68, 69)(Cost.Min),
  memModel: Cost.Constant(70)
}

export const mkPairDataV1: Builtin = {
  name: "mkPairData",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(107),
  memModel: Cost.Constant(108),
  call: ([a, b]: CekValue[]) => {
    return Result.all([expectData(a, 0), expectData(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: {
          first: a,
          second: b
        } satisfies Value.Value
      }))
    )
  }
}

export const mkPairDataV3: Builtin = {
  ...mkPairDataV1,
  cpuModel: Cost.Constant(112),
  memModel: Cost.Constant(113)
}

export const mkNilDataV1: Builtin = {
  name: "mkNilData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(103),
  memModel: Cost.Constant(104),
  call: ([unit]: CekValue[]) => {
    return expectUnit(unit, 0, "null").pipe(
      Result.map(() => ({
        _tag: "Const",
        value: {
          itemType: Type.Data,
          items: []
        } satisfies Value.Value
      }))
    )
  }
}

export const mkNilDataV3: Builtin = {
  ...mkNilDataV1,
  cpuModel: Cost.Constant(108),
  memModel: Cost.Constant(109)
}

export const mkNilPairDataV1: Builtin = {
  name: "mkNilPairData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(105),
  memModel: Cost.Constant(106),
  call: ([unit]: CekValue[]) => {
    return expectUnit(unit, 0, "null").pipe(
      Result.map(() => ({
        _tag: "Const",
        value: {
          itemType: Type.DataPair,
          items: []
        }
      }))
    )
  }
}

export const mkNilPairDataV3: Builtin = {
  ...mkNilPairDataV1,
  cpuModel: Cost.Constant(110),
  memModel: Cost.Constant(111)
}

export const serialiseDataV2: Builtin = {
  name: "serialiseData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(133, 134)(Cost.First),
  memModel: Cost.Linear(135, 136)(Cost.First),
  call: ([data]: CekValue[]) => {
    return expectData(data, 0).pipe(
      Result.map((data) => ({
        _tag: "Const",
        value: Bytes.toUint8Array(encodeData(data.data))
      }))
    )
  }
}

export const serialiseDataV3: Builtin = {
  ...serialiseDataV2,
  cpuModel: Cost.Linear(151, 152)(Cost.First),
  memModel: Cost.Linear(153, 154)(Cost.First)
}

export const verifyEcdsaSecp256k1SignatureV2: Builtin = {
  name: "verifyEcdsaSecp256k1Signature",
  forceCount: 0,
  nArgs: 3,
  cpuModel: Cost.Constant(167),
  memModel: Cost.Constant(168),
  call: () => {
    throw new Error("not yet implemented")
  }
}

export const verifyEcdsaSecp256k1SignatureV3: Builtin = {
  ...verifyEcdsaSecp256k1SignatureV2,
  cpuModel: Cost.Constant(185),
  memModel: Cost.Constant(186)
}

export const verifySchnorrSecp256k1SignatureV2: Builtin = {
  name: "verifySchnorrSecp256k1Signature",
  forceCount: 0,
  nArgs: 3,
  cpuModel: Cost.Linear(172, 173)(Cost.Second),
  memModel: Cost.Constant(174),
  call: () => {
    throw new Error("not yet implemented")
  }
}

export const verifySchnorrSecp256k1SignatureV3: Builtin = {
  ...verifySchnorrSecp256k1SignatureV2,
  cpuModel: Cost.Linear(190, 191)(Cost.Third),
  memModel: Cost.Constant(192)
}

function expectConst(
  arg: CekValue | undefined,
  index: number
): Result.Result<Value.Value, WrongArgType> {
  if (arg === undefined) {
    return Result.fail(new WrongArgType(index, "Const", "undefined"))
  } else if (arg._tag != "Const") {
    return Result.fail(new WrongArgType(index, "Const", arg._tag))
  } else {
    return Result.succeed(arg.value)
  }
}

function expectG1(
  arg: CekValue | undefined,
  index: number
): Result.Result<Crypto.Bls12_381.G1, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      typeof value == "object" && value != null && "g1Element" in value
        ? Result.succeed(Value.tupleToG1(value.g1Element))
        : Result.fail(
            new WrongArgType(
              index,
              "bls12_381_G1_element",
              Value.describeType(value)
            )
          )
    )
  )
}

function expectG2(
  arg: CekValue | undefined,
  index: number
): Result.Result<Crypto.Bls12_381.G2, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      typeof value == "object" && value != null && "g2Element" in value
        ? Result.succeed(Value.tupleToG2(value.g2Element))
        : Result.fail(
            new WrongArgType(
              index,
              "bls12_381_G2_element",
              Value.describeType(value)
            )
          )
    )
  )
}

function expectMlResult(
  arg: CekValue | undefined,
  index: number
): Result.Result<Crypto.Bls12_381.Fp12, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      typeof value == "object" && value != null && "mlResult" in value
        ? Result.succeed([
            [
              [value.mlResult[0][0][0], value.mlResult[0][0][1]],
              [value.mlResult[0][1][0], value.mlResult[0][1][1]],
              [value.mlResult[0][2][0], value.mlResult[0][2][1]]
            ],
            [
              [value.mlResult[1][0][0], value.mlResult[1][0][1]],
              [value.mlResult[1][1][0], value.mlResult[1][1][1]],
              [value.mlResult[1][2][0], value.mlResult[1][2][1]]
            ]
          ])
        : Result.fail(
            new WrongArgType(
              index,
              "bls12_381_mlresult",
              Value.describeType(value)
            )
          )
    )
  )
}

function expectBytes(
  arg: CekValue | undefined,
  index: number
): Result.Result<Uint8Array, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      value instanceof Uint8Array
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "bytes", Value.describeType(value))
          )
    )
  )
}

function expectInteger(
  arg: CekValue | undefined,
  index: number
): Result.Result<bigint, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      typeof value == "bigint"
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "integer", Value.describeType(value))
          )
    )
  )
}

function expectBool(
  arg: CekValue | undefined,
  index: number
): Result.Result<boolean, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      typeof value == "boolean"
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "bool", Value.describeType(value))
          )
    )
  )
}

function expectString(
  arg: CekValue | undefined,
  index: number
): Result.Result<string, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      typeof value == "string"
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "string", Value.describeType(value))
          )
    )
  )
}

function expectUnit(
  arg: CekValue | undefined,
  index: number,
  expected = "unit"
): Result.Result<null, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      value === null
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, expected, Value.describeType(value))
          )
    )
  )
}

function expectData(
  arg: CekValue | undefined,
  index: number
): Result.Result<Value.Data, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      Value.isData(value)
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "data", Value.describeType(value))
          )
    )
  )
}

function expectPair(
  arg: CekValue | undefined,
  index: number
): Result.Result<Value.Pair, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      Value.isPair(value)
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "pair", Value.describeType(value))
          )
    )
  )
}

function expectList(
  arg: CekValue | undefined,
  index: number,
  expected = "list"
): Result.Result<Value.List, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      Value.isList(value)
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, expected, Value.describeType(value))
          )
    )
  )
}

function expectArray(
  arg: CekValue | undefined,
  index: number
): Result.Result<Value.Array, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      Value.isArray(value)
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "array", Value.describeType(value))
          )
    )
  )
}

function expectAssetValue(
  arg: CekValue | undefined,
  index: number
): Result.Result<Value.AssetValue, WrongArgType> {
  return expectConst(arg, index).pipe(
    Result.flatMap((value) =>
      Value.isAssetValue(value)
        ? Result.succeed(value)
        : Result.fail(
            new WrongArgType(index, "value", Value.describeType(value))
          )
    )
  )
}

function sizedConst(
  arg: CekValue | undefined,
  size: (value: Value.Value) => number
): number {
  return arg?._tag == "Const" ? size(arg.value) : 1
}

function defaultArgSizes(args: readonly CekValue[]): number[] {
  return args.map((arg) => sizedConst(arg, (value) => Value.memSize(value)))
}

function withArgSize(
  args: readonly CekValue[],
  index: number,
  size: (value: Value.Value) => number
): number[] {
  const sizes = defaultArgSizes(args)
  sizes[index] = sizedConst(args[index], size)
  return sizes
}

function expectIntegerList(
  arg: CekValue | undefined,
  index: number
): Result.Result<readonly bigint[], WrongArgType> {
  return expectList(arg, index, "integer list").pipe(
    Result.flatMap((list) =>
      list.itemType == Type.Int
        ? Result.all(
            list.items.map((value) =>
              typeof value == "bigint"
                ? Result.succeed(value)
                : Result.fail(
                    new WrongArgType(
                      index,
                      "integer list",
                      Value.describeType(value)
                    )
                  )
            )
          )
        : Result.fail(
            new WrongArgType(index, "integer list", Value.describeType(list))
          )
    )
  )
}

function expectG1List(
  arg: CekValue | undefined,
  index: number
): Result.Result<readonly Crypto.Bls12_381.G1[], WrongArgType> {
  return expectList(arg, index, "bls12_381_G1_element list").pipe(
    Result.flatMap((list) =>
      list.itemType == Type.Bls12_381_G1Element
        ? Result.all(
            list.items.map((value) =>
              typeof value == "object" && value != null && "g1Element" in value
                ? Result.succeed(Value.tupleToG1(value.g1Element))
                : Result.fail(
                    new WrongArgType(
                      index,
                      "bls12_381_G1_element list",
                      Value.describeType(value)
                    )
                  )
            )
          )
        : Result.fail(
            new WrongArgType(
              index,
              "bls12_381_G1_element list",
              Value.describeType(list)
            )
          )
    )
  )
}

function expectG2List(
  arg: CekValue | undefined,
  index: number
): Result.Result<readonly Crypto.Bls12_381.G2[], WrongArgType> {
  return expectList(arg, index, "bls12_381_G2_element list").pipe(
    Result.flatMap((list) =>
      list.itemType == Type.Bls12_381_G2Element
        ? Result.all(
            list.items.map((value) =>
              typeof value == "object" && value != null && "g2Element" in value
                ? Result.succeed(Value.tupleToG2(value.g2Element))
                : Result.fail(
                    new WrongArgType(
                      index,
                      "bls12_381_G2_element list",
                      Value.describeType(value)
                    )
                  )
            )
          )
        : Result.fail(
            new WrongArgType(
              index,
              "bls12_381_G2_element list",
              Value.describeType(list)
            )
          )
    )
  )
}

function expectDataList(
  arg: CekValue | undefined,
  index: number
): Result.Result<Value.List, WrongArgType> {
  return expectList(arg, index, "data list").pipe(
    Result.flatMap((list) =>
      list.itemType == Type.Data
        ? Result.succeed(list)
        : Result.fail(
            new WrongArgType(index, "data list", Value.describeType(list))
          )
    )
  )
}

function expectDataPairList(
  arg: CekValue | undefined,
  index: number
): Result.Result<Value.List, WrongArgType> {
  return expectList(arg, index, "data pair list").pipe(
    Result.flatMap((list) =>
      list.itemType == Type.DataPair
        ? Result.succeed(list)
        : Result.fail(
            new WrongArgType(index, "data pair list", Value.describeType(list))
          )
    )
  )
}

function cryptoFailure(message: string): EncodingError.EncodingError {
  return Bytes.DecodeException([], message)
}

const BLS12_381_SCALAR_LOWER_BOUND = -(2n ** 4095n)
const BLS12_381_SCALAR_UPPER_BOUND = 2n ** 4095n - 1n

function bls12_381ScalarOutOfBounds(s: bigint): boolean {
  return s < BLS12_381_SCALAR_LOWER_BOUND || s > BLS12_381_SCALAR_UPPER_BOUND
}

function expectBls12_381Scalar(
  arg: CekValue | undefined,
  index: number,
  groupName: string
): Result.Result<bigint, WrongArgType | EncodingError.EncodingError> {
  return expectInteger(arg, index).pipe(
    Result.flatMap((s) =>
      bls12_381ScalarOutOfBounds(s)
        ? Result.fail(
            cryptoFailure(
              `Scalar exceeds 512-byte bound for ${groupName}.scalarMul`
            )
          )
        : Result.succeed(s)
    )
  )
}

function expectBls12_381Scalars(
  arg: CekValue | undefined,
  index: number,
  groupName: string
): Result.Result<
  readonly bigint[],
  WrongArgType | EncodingError.EncodingError
> {
  return expectIntegerList(arg, index).pipe(
    Result.flatMap((scalars) =>
      scalars.some(bls12_381ScalarOutOfBounds)
        ? Result.fail(
            cryptoFailure(
              `Scalar exceeds 512-byte bound for ${groupName}.multiScalarMul`
            )
          )
        : Result.succeed(scalars)
    )
  )
}

function expectBls12_381HashArgs(
  msg: CekValue | undefined,
  dst: CekValue | undefined
): Result.Result<
  [Uint8Array, Uint8Array],
  WrongArgType | EncodingError.EncodingError
> {
  return Result.all([expectBytes(msg, 0), expectBytes(dst, 1)]).pipe(
    Result.flatMap(([msg, dst]) =>
      dst.length > 255
        ? Result.fail(cryptoFailure("DSTs can be at most 255 bytes long"))
        : Result.succeed([msg, dst])
    )
  )
}

function tryCrypto<T>(
  fn: () => T
): Result.Result<T, EncodingError.EncodingError> {
  try {
    return Result.succeed(fn())
  } catch (e) {
    return Result.fail(
      cryptoFailure(e instanceof Error ? e.message : String(e))
    )
  }
}

function zipWithBls12_381MultiScalarMul<T>(
  scalars: readonly bigint[],
  points: readonly T[],
  zero: T,
  add: (a: T, b: T) => T,
  scalarMul: (s: bigint, p: T) => T
): T {
  const n = Math.min(scalars.length, points.length)
  let sum = zero

  for (let i = 0; i < n; i++) {
    sum = add(sum, scalarMul(scalars[i], points[i]))
  }

  return sum
}

export const bls12_381_G1_addV3: Builtin = {
  name: "bls12_381_G1_add",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(197),
  memModel: Cost.Constant(198),
  call: ([a, b]) =>
    Result.all([expectG1(a, 0), expectG1(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: { g1Element: Value.g1ToTuple(Crypto.Bls12_381.g1Add(a, b)) }
      }))
    )
}

export const bls12_381_G1_negV3: Builtin = {
  name: "bls12_381_G1_neg",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(206),
  memModel: Cost.Constant(207),
  call: ([a]) =>
    expectG1(a, 0).pipe(
      Result.map((a) => ({
        _tag: "Const",
        value: { g1Element: Value.g1ToTuple(Crypto.Bls12_381.g1Neg(a)) }
      }))
    )
}

export const bls12_381_G1_scalarMulV3: Builtin = {
  name: "bls12_381_G1_scalarMul",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(208, 209)(Cost.First),
  memModel: Cost.Constant(210),
  call: ([s, p]) =>
    Result.all([expectBls12_381Scalar(s, 0, "G1"), expectG1(p, 1)]).pipe(
      Result.map(([s, p]) => ({
        _tag: "Const",
        value: {
          g1Element: Value.g1ToTuple(Crypto.Bls12_381.g1ScalarMul(s, p))
        }
      }))
    )
}

export const bls12_381_G1_multiScalarMulV3: Builtin = {
  name: "bls12_381_G1_multiScalarMul",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(313, 314)(Cost.Min),
  memModel: Cost.Constant(315),
  call: ([scalars, points]) =>
    Result.all([
      expectBls12_381Scalars(scalars, 0, "G1"),
      expectG1List(points, 1)
    ]).pipe(
      Result.map(([scalars, points]) => ({
        _tag: "Const",
        value: {
          g1Element: Value.g1ToTuple(
            zipWithBls12_381MultiScalarMul(
              scalars,
              points,
              Crypto.Bls12_381.g1Zero(),
              Crypto.Bls12_381.g1Add,
              Crypto.Bls12_381.g1ScalarMul
            )
          )
        }
      }))
    )
}

export const bls12_381_G1_equalV3: Builtin = {
  name: "bls12_381_G1_equal",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(201),
  memModel: Cost.Constant(202),
  call: ([a, b]) =>
    Result.all([expectG1(a, 0), expectG1(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: Crypto.Bls12_381.g1Equals(a, b)
      }))
    )
}

export const bls12_381_G1_hashToGroupV3: Builtin = {
  name: "bls12_381_G1_hashToGroup",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(203, 204)(Cost.Sum),
  memModel: Cost.Constant(205),
  call: ([msg, dst]) =>
    expectBls12_381HashArgs(msg, dst).pipe(
      Result.flatMap(([msg, dst]) =>
        tryCrypto(() => Crypto.Bls12_381.g1HashToGroup(msg, dst)).pipe(
          Result.map((p) => ({
            _tag: "Const",
            value: { g1Element: Value.g1ToTuple(p) }
          }))
        )
      )
    )
}

export const bls12_381_G1_compressV3: Builtin = {
  name: "bls12_381_G1_compress",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(199),
  memModel: Cost.Constant(200),
  call: ([a]) =>
    expectG1(a, 0).pipe(
      Result.map((a) => ({
        _tag: "Const",
        value: Crypto.Bls12_381.g1Compress(a)
      }))
    )
}

export const bls12_381_G1_uncompressV3: Builtin = {
  name: "bls12_381_G1_uncompress",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(211),
  memModel: Cost.Constant(212),
  call: ([a]) =>
    expectBytes(a, 0).pipe(
      Result.flatMap((bytes) =>
        Crypto.Bls12_381.g1Uncompress(bytes).pipe(
          Result.map((p) => ({
            _tag: "Const",
            value: { g1Element: Value.g1ToTuple(p) }
          }))
        )
      )
    )
}

export const bls12_381_G2_addV3: Builtin = {
  name: "bls12_381_G2_add",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(213),
  memModel: Cost.Constant(214),
  call: ([a, b]) =>
    Result.all([expectG2(a, 0), expectG2(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: { g2Element: Value.g2ToTuple(Crypto.Bls12_381.g2Add(a, b)) }
      }))
    )
}

export const bls12_381_G2_negV3: Builtin = {
  name: "bls12_381_G2_neg",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(222),
  memModel: Cost.Constant(223),
  call: ([a]) =>
    expectG2(a, 0).pipe(
      Result.map((a) => ({
        _tag: "Const",
        value: { g2Element: Value.g2ToTuple(Crypto.Bls12_381.g2Neg(a)) }
      }))
    )
}

export const bls12_381_G2_scalarMulV3: Builtin = {
  name: "bls12_381_G2_scalarMul",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(224, 225)(Cost.First),
  memModel: Cost.Constant(226),
  call: ([s, p]) =>
    Result.all([expectBls12_381Scalar(s, 0, "G2"), expectG2(p, 1)]).pipe(
      Result.map(([s, p]) => ({
        _tag: "Const",
        value: {
          g2Element: Value.g2ToTuple(Crypto.Bls12_381.g2ScalarMul(s, p))
        }
      }))
    )
}

export const bls12_381_G2_multiScalarMulV3: Builtin = {
  name: "bls12_381_G2_multiScalarMul",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(316, 317)(Cost.Min),
  memModel: Cost.Constant(318),
  call: ([scalars, points]) =>
    Result.all([
      expectBls12_381Scalars(scalars, 0, "G2"),
      expectG2List(points, 1)
    ]).pipe(
      Result.map(([scalars, points]) => ({
        _tag: "Const",
        value: {
          g2Element: Value.g2ToTuple(
            zipWithBls12_381MultiScalarMul(
              scalars,
              points,
              Crypto.Bls12_381.g2Zero(),
              Crypto.Bls12_381.g2Add,
              Crypto.Bls12_381.g2ScalarMul
            )
          )
        }
      }))
    )
}

export const bls12_381_G2_equalV3: Builtin = {
  name: "bls12_381_G2_equal",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(217),
  memModel: Cost.Constant(218),
  call: ([a, b]) =>
    Result.all([expectG2(a, 0), expectG2(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: Crypto.Bls12_381.g2Equals(a, b)
      }))
    )
}

export const bls12_381_G2_hashToGroupV3: Builtin = {
  name: "bls12_381_G2_hashToGroup",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(219, 220)(Cost.Sum),
  memModel: Cost.Constant(221),
  call: ([msg, dst]) =>
    expectBls12_381HashArgs(msg, dst).pipe(
      Result.flatMap(([msg, dst]) =>
        tryCrypto(() => Crypto.Bls12_381.g2HashToGroup(msg, dst)).pipe(
          Result.map((p) => ({
            _tag: "Const",
            value: { g2Element: Value.g2ToTuple(p) }
          }))
        )
      )
    )
}

export const bls12_381_G2_compressV3: Builtin = {
  name: "bls12_381_G2_compress",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(215),
  memModel: Cost.Constant(216),
  call: ([a]) =>
    expectG2(a, 0).pipe(
      Result.map((a) => ({
        _tag: "Const",
        value: Crypto.Bls12_381.g2Compress(a)
      }))
    )
}

export const bls12_381_G2_uncompressV3: Builtin = {
  name: "bls12_381_G2_uncompress",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Constant(227),
  memModel: Cost.Constant(228),
  call: ([a]) =>
    expectBytes(a, 0).pipe(
      Result.flatMap((bytes) =>
        Crypto.Bls12_381.g2Uncompress(bytes).pipe(
          Result.map((p) => ({
            _tag: "Const",
            value: { g2Element: Value.g2ToTuple(p) }
          }))
        )
      )
    )
}

export const bls12_381_millerLoopV3: Builtin = {
  name: "bls12_381_millerLoop",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(231),
  memModel: Cost.Constant(232),
  call: ([a, b]) =>
    Result.all([expectG1(a, 0), expectG2(b, 1)]).pipe(
      Result.flatMap(([a, b]) =>
        tryCrypto(() => Crypto.Bls12_381.millerLoop(a, b)).pipe(
          Result.map((mlResult) => ({ _tag: "Const", value: { mlResult } }))
        )
      )
    )
}

export const bls12_381_mulMlResultV3: Builtin = {
  name: "bls12_381_mulMlResult",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(233),
  memModel: Cost.Constant(234),
  call: ([a, b]) =>
    Result.all([expectMlResult(a, 0), expectMlResult(b, 1)]).pipe(
      Result.map(([a, b]) => ({
        _tag: "Const",
        value: { mlResult: Crypto.Bls12_381.mulMlResult(a, b) }
      }))
    )
}

export const bls12_381_finalVerifyV3: Builtin = {
  name: "bls12_381_finalVerify",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Constant(229),
  memModel: Cost.Constant(230),
  call: ([a, b]) =>
    Result.all([expectMlResult(a, 0), expectMlResult(b, 1)]).pipe(
      Result.flatMap(([a, b]) =>
        tryCrypto(() => Crypto.Bls12_381.finalVerify(a, b)).pipe(
          Result.map((value) => ({ _tag: "Const", value }))
        )
      )
    )
}

const MAX_INTEGER_TO_BYTESTRING_WIDTH = 8192n

function integerToByteStringWidthSize(value: Value.Value): number {
  if (
    typeof value != "bigint" ||
    value < 0n ||
    value > MAX_INTEGER_TO_BYTESTRING_WIDTH
  ) {
    return Value.memSize(value)
  }

  const width = Number(value)
  return width == 0 ? 0 : Math.floor((width - 1) / 8) + 1
}

function encodeUnsignedInteger(
  bigEndian: boolean,
  width: bigint,
  value: bigint
): Result.Result<Uint8Array, InvalidArgument> {
  if (width < 0n || width > MAX_INTEGER_TO_BYTESTRING_WIDTH) {
    return Result.fail(
      new InvalidArgument({
        message: `integerToByteString: width must be between 0 and ${MAX_INTEGER_TO_BYTESTRING_WIDTH}`
      })
    )
  }

  if (value < 0n) {
    return Result.fail(
      new InvalidArgument({
        message: "integerToByteString: value must be non-negative"
      })
    )
  }

  let bytes = value == 0n && width == 0n ? [] : BigEndian.encode(value)

  if (bytes.length > Number(MAX_INTEGER_TO_BYTESTRING_WIDTH)) {
    return Result.fail(
      new InvalidArgument({
        message: "integerToByteString: value exceeds the 8192-byte limit"
      })
    )
  }

  const targetWidth = Number(width)

  if (targetWidth != 0 && bytes.length > targetWidth) {
    return Result.fail(
      new InvalidArgument({
        message: `integerToByteString: value does not fit in ${targetWidth} bytes`
      })
    )
  }

  if (!bigEndian) {
    bytes.reverse()
  }

  if (targetWidth != 0 && bytes.length != targetWidth) {
    bytes = bigEndian
      ? Bytes.prepad(bytes, targetWidth)
      : Bytes.pad(bytes, targetWidth)
  }

  return Result.succeed(Bytes.toUint8Array(bytes))
}

export const integerToByteStringV3: Builtin = {
  name: "integerToByteString",
  forceCount: 0,
  nArgs: 3,
  cpuModel: Cost.QuadZ(241, 242, 243),
  memModel: Cost.LiteralYOrLinearZ(244, 245),
  argSizes: (args) => withArgSize(args, 1, integerToByteStringWidthSize),
  call: ([bigEndian, width, value]) =>
    Result.all([
      expectBool(bigEndian, 0),
      expectInteger(width, 1),
      expectInteger(value, 2)
    ]).pipe(
      Result.flatMap(([bigEndian, width, value]) =>
        encodeUnsignedInteger(bigEndian, width, value)
      ),
      Result.map((value) => ({ _tag: "Const", value }))
    )
}

export const byteStringToIntegerV3: Builtin = {
  name: "byteStringToInteger",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.QuadY(246, 247, 248),
  memModel: Cost.Linear(249, 250)(Cost.Second),
  call: ([bigEndian, bytes]) =>
    Result.all([expectBool(bigEndian, 0), expectBytes(bytes, 1)]).pipe(
      Result.flatMap(([bigEndian, bytes]) =>
        bytes.length == 0
          ? Result.succeed(0n)
          : bigEndian
            ? BigEndian.decode(bytes)
            : LittleEndian.decode(bytes)
      ),
      Result.map((value) => ({ _tag: "Const", value }))
    )
}

export const lengthOfArrayV3: Builtin = {
  name: "lengthOfArray",
  forceCount: 1,
  nArgs: 1,
  cpuModel: Cost.Constant(305),
  memModel: Cost.Constant(306),
  call: ([array]) =>
    expectArray(array, 0).pipe(
      Result.map(({ items }) => ({
        _tag: "Const",
        value: BigInt(items.length)
      }))
    )
}

export const listToArrayV3: Builtin = {
  name: "listToArray",
  forceCount: 1,
  nArgs: 1,
  cpuModel: Cost.Linear(307, 308)(Cost.First),
  memModel: Cost.Linear(309, 310)(Cost.First),
  argSizes: (args) =>
    withArgSize(args, 0, (value) =>
      Value.isList(value) ? value.items.length : Value.memSize(value)
    ),
  call: ([list]) =>
    expectList(list, 0).pipe(
      Result.map(({ itemType, items }) => ({
        _tag: "Const",
        value: { _tag: "Array", itemType, items: items.slice() }
      }))
    )
}

export const indexArrayV3: Builtin = {
  name: "indexArray",
  forceCount: 1,
  nArgs: 2,
  cpuModel: Cost.Constant(311),
  memModel: Cost.Constant(312),
  call: ([array, index]) =>
    Result.all([expectArray(array, 0), expectInteger(index, 1)]).pipe(
      Result.flatMap(([{ items }, i]) =>
        i < 0n || i >= BigInt(items.length)
          ? Result.fail(new OutOfRange(items.length, Number(i)))
          : Result.succeed({ _tag: "Const" as const, value: items[Number(i)] })
      )
    )
}

export const insertCoinV3: Builtin = {
  name: "insertCoin",
  forceCount: 0,
  nArgs: 4,
  cpuModel: Cost.Linear(319, 320)(Cost.Fourth),
  memModel: Cost.Linear(321, 322)(Cost.Fourth),
  argSizes: (args) =>
    withArgSize(args, 3, (value) =>
      Value.isAssetValue(value)
        ? Value.assetValueMaxDepth(value)
        : Value.memSize(value)
    ),
  call: ([policy, name, quantity, value]) =>
    Result.all([
      expectBytes(policy, 0),
      expectBytes(name, 1),
      expectInteger(quantity, 2),
      expectAssetValue(value, 3)
    ]).pipe(
      Result.flatMap(([policy, name, quantity, value]) =>
        Value.insertCoin(policy, name, quantity, value)
      ),
      Result.map((value) => ({ _tag: "Const", value }))
    )
}

export const lookupCoinV3: Builtin = {
  name: "lookupCoin",
  forceCount: 0,
  nArgs: 3,
  cpuModel: Cost.Linear(323, 324)(Cost.Third),
  memModel: Cost.Constant(325),
  argSizes: (args) =>
    withArgSize(args, 2, (value) =>
      Value.isAssetValue(value)
        ? Value.assetValueMaxDepth(value)
        : Value.memSize(value)
    ),
  call: ([policy, name, value]) =>
    Result.all([
      expectBytes(policy, 0),
      expectBytes(name, 1),
      expectAssetValue(value, 2)
    ]).pipe(
      Result.map(([policy, name, value]) => ({
        _tag: "Const",
        value: Value.lookupCoin(policy, name, value)
      }))
    )
}

export const unionValueV3: Builtin = {
  name: "unionValue",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.InteractionXY(326, 327, 328, 329),
  memModel: Cost.Linear(330, 331)(Cost.Sum),
  call: ([a, b]) =>
    Result.all([expectAssetValue(a, 0), expectAssetValue(b, 1)]).pipe(
      Result.flatMap(([a, b]) => Value.unionAssetValues(a, b)),
      Result.map((value) => ({ _tag: "Const", value }))
    )
}

export const valueContainsV3: Builtin = {
  name: "valueContains",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.ConstantBelowDiag(332)(Cost.LinearXY(333, 334, 335)),
  memModel: Cost.Constant(336),
  call: ([container, contained]) =>
    Result.all([
      expectAssetValue(container, 0),
      expectAssetValue(contained, 1)
    ]).pipe(
      Result.flatMap(([container, contained]) =>
        Value.assetValueContains(container, contained)
      ),
      Result.map((value) => ({ _tag: "Const", value }))
    )
}

export const valueDataV3: Builtin = {
  name: "valueData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.Linear(337, 338)(Cost.First),
  memModel: Cost.Linear(339, 340)(Cost.First),
  call: ([value]) =>
    expectAssetValue(value, 0).pipe(
      Result.flatMap(Value.assetValueToData),
      Result.map((data) => ({ _tag: "Const", value: { data } }))
    )
}

export const unValueDataV3: Builtin = {
  name: "unValueData",
  forceCount: 0,
  nArgs: 1,
  cpuModel: Cost.QuadX(341, 342, 343),
  memModel: Cost.Linear(344, 345)(Cost.First),
  argSizes: (args) =>
    withArgSize(args, 0, (value) =>
      Value.isData(value)
        ? Value.dataNodeCount(value.data)
        : Value.memSize(value)
    ),
  call: ([value]) =>
    expectData(value, 0).pipe(
      Result.flatMap(({ data }) => Value.assetValueFromData(data)),
      Result.map((value) => ({ _tag: "Const", value }))
    )
}

export const scaleValueV3: Builtin = {
  name: "scaleValue",
  forceCount: 0,
  nArgs: 2,
  cpuModel: Cost.Linear(346, 347)(Cost.Second),
  memModel: Cost.Linear(348, 349)(Cost.Second),
  call: ([scalar, value]) =>
    Result.all([expectInteger(scalar, 0), expectAssetValue(value, 1)]).pipe(
      Result.flatMap(([scalar, value]) => Value.scaleAssetValue(scalar, value)),
      Result.map((value) => ({ _tag: "Const", value }))
    )
}

export const V1: Builtin[] = [
  addIntegerV1, // 0
  subtractIntegerV1, // 1
  multiplyIntegerV1, // 2
  divideIntegerV1, // 3
  quotientIntegerV1, // 4
  remainderIntegerV1, // 5
  modIntegerV1, // 6
  equalsIntegerV1, // 7
  lessThanIntegerV1, // 8
  lessThanEqualsIntegerV1, // 9
  appendByteStringV1, // 10
  consByteStringV1, // 11
  sliceByteStringV1, // 12
  lengthOfByteStringV1, // 13
  indexByteStringV1, // 14
  equalsByteStringV1, // 15
  lessThanByteStringV1, // 16
  lessThanEqualsByteStringV1, // 17
  sha2_256V1, // 18
  sha3_256V1, // 19
  blake2b_256V1, // 20
  verifyEd25519SignatureV1, // 21
  appendStringV1, // 22
  equalsStringV1, // 23
  encodeUtf8V1, // 24
  decodeUtf8V1, // 25
  ifThenElseV1, // 26
  chooseUnitV1, // 27
  traceV1, // 28
  fstPairV1, // 29
  sndPairV1, // 30
  chooseListV1, // 31
  mkConsV1, // 32
  headListV1, // 33
  tailListV1, // 34
  nullListV1, // 35
  chooseDataV1, // 36
  constrDataV1, // 37
  mapDataV1, // 38
  listDataV1, // 39
  iDataV1, // 40
  bDataV1, // 41
  unConstrDataV1, // 42
  unMapDataV1, // 43
  unListDataV1, // 44
  unIDataV1, // 45
  unBDataV1, // 46
  equalsDataV1, // 47
  mkPairDataV1, // 48
  mkNilDataV1, // 49
  mkNilPairDataV1 // 50
]

export const V2: Builtin[] = [
  addIntegerV1, // 0
  subtractIntegerV2, // 1
  multiplyIntegerV2, // 2
  divideIntegerV1, // 3
  quotientIntegerV1, // 4
  remainderIntegerV1, // 5
  modIntegerV1, // 6
  equalsIntegerV1, // 7
  lessThanIntegerV1, // 8
  lessThanEqualsIntegerV1, // 9
  appendByteStringV1, // 10
  consByteStringV1, // 11
  sliceByteStringV2, // 12
  lengthOfByteStringV1, // 13
  indexByteStringV1, // 14
  equalsByteStringV1, // 15
  lessThanByteStringV1, // 16
  lessThanEqualsByteStringV1, // 17
  sha2_256V2, // 18
  sha3_256V2, // 19
  blake2b_256V1, // 20
  verifyEd25519SignatureV2, // 21
  appendStringV1, // 22
  equalsStringV1, // 23
  encodeUtf8V1, // 24
  decodeUtf8V1, // 25
  ifThenElseV1, // 26
  chooseUnitV1, // 27
  traceV2, // 28
  fstPairV1, // 29
  sndPairV2, // 30
  chooseListV1, // 31
  mkConsV1, // 32
  headListV1, // 33
  tailListV2, // 34
  nullListV1, // 35
  chooseDataV1, // 36
  constrDataV1, // 37
  mapDataV1, // 38
  listDataV1, // 39
  iDataV1, // 40
  bDataV1, // 41
  unConstrDataV2, // 42
  unMapDataV2, // 43
  unListDataV2, // 44
  unIDataV2, // 45
  unBDataV2, // 46
  equalsDataV1, // 47
  mkPairDataV1, // 48
  mkNilDataV1, // 49
  mkNilPairDataV1, // 50
  serialiseDataV2, // 51
  verifyEcdsaSecp256k1SignatureV2, // 52
  verifySchnorrSecp256k1SignatureV2 // 53
]

export const V3: (Builtin | undefined)[] = [
  addIntegerV1, // 0
  subtractIntegerV3, // 1
  multiplyIntegerV3, // 2
  divideIntegerV3, // 3
  quotientIntegerV3, // 4
  remainderIntegerV3, // 5
  modIntegerV3, // 6
  equalsIntegerV3, // 7
  lessThanIntegerV3, // 8
  lessThanEqualsIntegerV3, // 9
  appendByteStringV1, // 10
  consByteStringV1, // 11,
  sliceByteStringV3, // 12
  lengthOfByteStringV3, // 13
  indexByteStringV3, // 14
  equalsByteStringV3, // 15
  lessThanByteStringV3, // 16
  lessThanEqualsByteStringV3, // 17
  sha2_256V3, // 18
  sha3_256V3, // 19
  blake2b_256V1, // 20
  verifyEd25519SignatureV3, // 21
  appendStringV1, // 22
  equalsStringV3, // 23
  encodeUtf8V3, // 24
  decodeUtf8V1, // 25
  ifThenElseV3, // 26
  chooseUnitV1, // 27
  traceV3, // 28
  fstPairV3, // 29
  sndPairV3, // 30
  chooseListV1, // 31
  mkConsV3, // 32
  headListV3, // 33
  tailListV3, // 34
  nullListV3, // 35,
  chooseDataV1, // 36
  constrDataV1, // 37
  mapDataV3, // 38
  listDataV3, // 39
  iDataV3, // 40
  bDataV1, // 41
  unConstrDataV3, // 42
  unMapDataV3, // 43
  unListDataV3, // 44
  unIDataV3, // 45
  unBDataV3, // 46
  equalsDataV3, // 47
  mkPairDataV3, // 48
  mkNilDataV3, // 49
  mkNilPairDataV3, // 50
  serialiseDataV3, // 51
  verifyEcdsaSecp256k1SignatureV3, // 52
  verifySchnorrSecp256k1SignatureV3, // 53
  bls12_381_G1_addV3, // 54
  bls12_381_G1_negV3, // 55
  bls12_381_G1_scalarMulV3, // 56
  bls12_381_G1_equalV3, // 57
  bls12_381_G1_compressV3, // 58
  bls12_381_G1_uncompressV3, // 59
  bls12_381_G1_hashToGroupV3, // 60
  bls12_381_G2_addV3, // 61
  bls12_381_G2_negV3, // 62
  bls12_381_G2_scalarMulV3, // 63
  bls12_381_G2_equalV3, // 64
  bls12_381_G2_compressV3, // 65
  bls12_381_G2_uncompressV3, // 66
  bls12_381_G2_hashToGroupV3, // 67
  bls12_381_millerLoopV3, // 68
  bls12_381_mulMlResultV3, // 69
  bls12_381_finalVerifyV3, // 70
  keccak_256V3, // 71
  blake2b_224V3, // 72
  integerToByteStringV3, // 73
  byteStringToIntegerV3, // 74
  ...globalThis.Array<Builtin | undefined>(14), // 75-88, not implemented yet
  lengthOfArrayV3, // 89
  listToArrayV3, // 90
  indexArrayV3, // 91
  bls12_381_G1_multiScalarMulV3, // 92
  bls12_381_G2_multiScalarMulV3, // 93
  insertCoinV3, // 94
  lookupCoinV3, // 95
  unionValueV3, // 96
  valueContainsV3, // 97
  valueDataV3, // 98
  unValueDataV3, // 99
  scaleValueV3 // 100
]
