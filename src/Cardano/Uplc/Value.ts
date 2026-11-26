import { Result, Schema } from "effect"
import { Hex } from "effect/encoding"
import * as BigEndian from "../../Codecs/BigEndian.js"
import * as Bits from "../../Codecs/Bits.js"
import {
  compare as compareBytes,
  toArray,
  toUint8Array
} from "../../Codecs/Bytes.js"
import * as Flat from "../../Codecs/Flat.js"
import * as Utf8 from "../../Codecs/Utf8.js"
import * as ZigZag from "../../Codecs/ZigZag.js"
import * as Bls12_381 from "../../Crypto/Bls12_381.js"
import { zipWith } from "../../ResultZipWith.js"
import * as Data from "./Data.js"
import * as Type from "./Type.js"

// these value Schemas don't encode to JSON

const SuspendedValue = Schema.suspend((): Schema.Codec<Value, Value> => Value)

export const Bool = Schema.Boolean

export type Bool = typeof Bool.Type

export const ByteArray = Schema.Uint8Array

export type ByteArray = typeof ByteArray.Type

const Data$ = Schema.Struct({
  data: Data.Data
})

type Data$ = (typeof Data$)["Type"]

export { Data$ as Data }

export function isData(v: Value): v is Data$ {
  return typeof v == "object" && v != null && "data" in v
}

export const Int = Schema.BigInt

export type Int = typeof Int.Type

export const String = Schema.String

export type String = typeof String.Type

export const Unit = Schema.Null

export type Unit = typeof Unit.Type

export type List = {
  readonly itemType: Type.Type // needed for empty lists
  readonly items: readonly Value[]
}

export const List = Schema.Struct({
  itemType: Schema.toType(Type.Type),
  items: Schema.Array(SuspendedValue)
})

export function isList(v: Value): v is List {
  return (
    typeof v == "object" &&
    v != null &&
    "items" in v &&
    !("_tag" in v && v._tag == "Array")
  )
}

export type Array = {
  readonly _tag: "Array"
  readonly itemType: Type.Type
  readonly items: readonly Value[]
}

export const Array = Schema.TaggedStruct("Array", {
  itemType: Schema.toType(Type.Type),
  items: Schema.Array(SuspendedValue)
}).pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const result = makeArray(value.itemType, value.items)
      return Result.isSuccess(result) || result.failure.message
    })
  )
)

export function isArray(v: Value): v is Array {
  return typeof v == "object" && v != null && "_tag" in v && v._tag == "Array"
}

export type AssetValueToken = {
  readonly name: Uint8Array
  readonly quantity: bigint
}

export type AssetValuePolicy = {
  readonly policy: Uint8Array
  readonly tokens: readonly AssetValueToken[]
}

/** Runtime representation of the UPLC `value` primitive. */
export type AssetValue = {
  readonly _tag: "AssetValue"
  readonly entries: readonly AssetValuePolicy[]
  readonly totalSize: number
  readonly maxInnerSize: number
  readonly negativeAmounts: number
}

const AssetValueToken = Schema.Struct({
  name: Schema.Uint8Array,
  quantity: Schema.BigInt
})

const AssetValuePolicy = Schema.Struct({
  policy: Schema.Uint8Array,
  tokens: Schema.Array(AssetValueToken)
})

export const AssetValue = Schema.TaggedStruct("AssetValue", {
  entries: Schema.Array(AssetValuePolicy),
  totalSize: Schema.Int,
  maxInnerSize: Schema.Int,
  negativeAmounts: Schema.Int
}).pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const result = makeAssetValue(value.entries)

      if (Result.isFailure(result)) {
        return result.failure.message
      }

      const canonical = result.success
      return (
        (canonical.totalSize == value.totalSize &&
          canonical.maxInnerSize == value.maxInnerSize &&
          canonical.negativeAmounts == value.negativeAmounts) ||
        "invalid cached value metrics"
      )
    })
  )
)

export function isAssetValue(v: Value): v is AssetValue {
  return (
    typeof v == "object" && v != null && "_tag" in v && v._tag == "AssetValue"
  )
}

export class AssetValueError extends Error {}

export const MIN_ASSET_QUANTITY = -(2n ** 127n)
export const MAX_ASSET_QUANTITY = 2n ** 127n - 1n
export const MAX_ASSET_KEY_LENGTH = 32
export const MAX_VALUE_DATA_SIZE = 40_000

export function makeArray(
  itemType: Type.Type,
  items: readonly Value[]
): Result.Result<Array, Error> {
  for (const item of items) {
    if (toType(item) != itemType) {
      return Result.fail(
        new Error(
          `array item has type ${describeType(item)}, expected ${Type.toString(itemType)}`
        )
      )
    }
  }

  return Result.succeed({ _tag: "Array", itemType, items: items.slice() })
}

function isQuantity(value: bigint): boolean {
  return value >= MIN_ASSET_QUANTITY && value <= MAX_ASSET_QUANTITY
}

function copyAssetEntries(
  entries: readonly AssetValuePolicy[]
): AssetValuePolicy[] {
  return entries.map(({ policy, tokens }) => ({
    policy: policy.slice(),
    tokens: tokens.map(({ name, quantity }) => ({
      name: name.slice(),
      quantity
    }))
  }))
}

export function makeAssetValue(
  inputEntries: readonly AssetValuePolicy[],
  context = "value"
): Result.Result<AssetValue, AssetValueError> {
  const entries = copyAssetEntries(inputEntries)
  let previousPolicy: Uint8Array | undefined
  let totalSize = 0
  let maxInnerSize = 0
  let negativeAmounts = 0

  for (const { policy, tokens } of entries) {
    if (policy.length > MAX_ASSET_KEY_LENGTH) {
      return Result.fail(new AssetValueError(`${context}: invalid policy key`))
    }

    if (previousPolicy && compareBytes(previousPolicy, policy) >= 0) {
      return Result.fail(
        new AssetValueError(`${context}: policy keys not strictly ascending`)
      )
    }

    if (tokens.length == 0) {
      return Result.fail(new AssetValueError(`${context}: empty token map`))
    }

    let previousName: Uint8Array | undefined

    for (const { name, quantity } of tokens) {
      if (name.length > MAX_ASSET_KEY_LENGTH) {
        return Result.fail(new AssetValueError(`${context}: invalid token key`))
      }

      if (previousName && compareBytes(previousName, name) >= 0) {
        return Result.fail(
          new AssetValueError(`${context}: token keys not strictly ascending`)
        )
      }

      if (quantity == 0n) {
        return Result.fail(new AssetValueError(`${context}: zero quantity`))
      }

      if (!isQuantity(quantity)) {
        return Result.fail(
          new AssetValueError(
            `${context}: quantity out of signed 128-bit bounds`
          )
        )
      }

      if (quantity < 0n) {
        negativeAmounts++
      }

      previousName = name
    }

    totalSize += tokens.length
    maxInnerSize = Math.max(maxInnerSize, tokens.length)
    previousPolicy = policy
  }

  return Result.succeed({
    _tag: "AssetValue",
    entries,
    totalSize,
    maxInnerSize,
    negativeAmounts
  })
}

export const emptyAssetValue: AssetValue = {
  _tag: "AssetValue",
  entries: [],
  totalSize: 0,
  maxInnerSize: 0,
  negativeAmounts: 0
}

function normalizeAssetValue(
  entries: readonly AssetValuePolicy[],
  context: string
): Result.Result<AssetValue, AssetValueError> {
  const policies = new Map<
    string,
    { policy: Uint8Array; tokens: Map<string, AssetValueToken> }
  >()

  for (const { policy, tokens } of entries) {
    const policyHex = Hex.encode(policy)
    let target = policies.get(policyHex)

    if (!target) {
      target = { policy, tokens: new Map() }
      policies.set(policyHex, target)
    }

    for (const token of tokens) {
      if (token.quantity != 0n) {
        target.tokens.set(Hex.encode(token.name), token)
      }
    }
  }

  const normalized = globalThis.Array.from(policies.values())
    .map(({ policy, tokens }) => ({
      policy,
      tokens: globalThis.Array.from(tokens.values()).sort((a, b) =>
        compareBytes(a.name, b.name)
      )
    }))
    .filter(({ tokens }) => tokens.length > 0)
    .sort((a, b) => compareBytes(a.policy, b.policy))

  return makeAssetValue(normalized, context)
}

export function assetValueMaxDepth(value: AssetValue): number {
  const logSize = (size: number) =>
    size == 0 ? 0 : Math.floor(Math.log2(size)) + 1

  return logSize(value.entries.length) + logSize(value.maxInnerSize)
}

export function dataNodeCount(data: Data.Data): number {
  if ("fields" in data) {
    return 1 + data.fields.reduce((sum, field) => sum + dataNodeCount(field), 0)
  } else if ("list" in data) {
    return 1 + data.list.reduce((sum, item) => sum + dataNodeCount(item), 0)
  } else if ("map" in data) {
    return (
      1 +
      data.map.reduce(
        (sum, { k, v }) => sum + dataNodeCount(k) + dataNodeCount(v),
        0
      )
    )
  } else {
    return 1
  }
}

export function lookupCoin(
  policy: Uint8Array,
  name: Uint8Array,
  value: AssetValue
): bigint {
  if (
    policy.length > MAX_ASSET_KEY_LENGTH ||
    name.length > MAX_ASSET_KEY_LENGTH
  ) {
    return 0n
  }

  const policyEntry = value.entries.find(
    (entry) => compareBytes(entry.policy, policy) == 0
  )
  const token = policyEntry?.tokens.find(
    (token) => compareBytes(token.name, name) == 0
  )

  return token?.quantity ?? 0n
}

export function insertCoin(
  policy: Uint8Array,
  name: Uint8Array,
  quantity: bigint,
  value: AssetValue
): Result.Result<AssetValue, AssetValueError> {
  if (quantity == 0n) {
    return normalizeAssetValue(
      value.entries.map((entry) => ({
        policy: entry.policy,
        tokens:
          compareBytes(entry.policy, policy) == 0
            ? entry.tokens.filter(
                (token) => compareBytes(token.name, name) != 0
              )
            : entry.tokens
      })),
      "insertCoin"
    )
  }

  if (policy.length > MAX_ASSET_KEY_LENGTH) {
    return Result.fail(new AssetValueError("insertCoin: invalid policy key"))
  }

  if (name.length > MAX_ASSET_KEY_LENGTH) {
    return Result.fail(new AssetValueError("insertCoin: invalid token key"))
  }

  if (!isQuantity(quantity)) {
    return Result.fail(
      new AssetValueError("insertCoin: quantity out of signed 128-bit bounds")
    )
  }

  const entries = value.entries.map((entry) => ({
    policy: entry.policy,
    tokens: entry.tokens.slice()
  }))
  let policyEntry = entries.find(
    (entry) => compareBytes(entry.policy, policy) == 0
  )

  if (!policyEntry) {
    policyEntry = { policy, tokens: [] }
    entries.push(policyEntry)
  }

  policyEntry.tokens = policyEntry.tokens.filter(
    (token) => compareBytes(token.name, name) != 0
  )
  policyEntry.tokens.push({ name, quantity })

  return normalizeAssetValue(entries, "insertCoin")
}

export function unionAssetValues(
  a: AssetValue,
  b: AssetValue
): Result.Result<AssetValue, AssetValueError> {
  const quantities = new Map<
    string,
    { policy: Uint8Array; name: Uint8Array; quantity: bigint }
  >()

  for (const value of [a, b]) {
    for (const { policy, tokens } of value.entries) {
      for (const { name, quantity } of tokens) {
        const key = `${Hex.encode(policy)}:${Hex.encode(name)}`
        const previous = quantities.get(key)
        const combined = (previous?.quantity ?? 0n) + quantity

        if (!isQuantity(combined)) {
          return Result.fail(
            new AssetValueError(
              "unionValue: quantity out of signed 128-bit bounds"
            )
          )
        }

        quantities.set(key, { policy, name, quantity: combined })
      }
    }
  }

  const grouped = new Map<
    string,
    { policy: Uint8Array; tokens: AssetValueToken[] }
  >()

  for (const { policy, name, quantity } of quantities.values()) {
    const policyHex = Hex.encode(policy)
    const entry = grouped.get(policyHex) ?? { policy, tokens: [] }
    entry.tokens = entry.tokens.concat([{ name, quantity }])
    grouped.set(policyHex, entry)
  }

  return normalizeAssetValue(
    globalThis.Array.from(grouped.values()),
    "unionValue"
  )
}

export function assetValueContains(
  container: AssetValue,
  contained: AssetValue
): Result.Result<boolean, AssetValueError> {
  if (container.negativeAmounts > 0) {
    return Result.fail(
      new AssetValueError(
        "valueContains: first value contains negative amounts"
      )
    )
  }

  if (contained.negativeAmounts > 0) {
    return Result.fail(
      new AssetValueError(
        "valueContains: second value contains negative amounts"
      )
    )
  }

  if (container.totalSize < contained.totalSize) {
    return Result.succeed(false)
  }

  return Result.succeed(
    contained.entries.every(({ policy, tokens }) =>
      tokens.every(
        ({ name, quantity }) => lookupCoin(policy, name, container) >= quantity
      )
    )
  )
}

export function assetValueToData(
  value: AssetValue
): Result.Result<Data.Data, AssetValueError> {
  if (value.totalSize > MAX_VALUE_DATA_SIZE) {
    return Result.fail(
      new AssetValueError(
        `valueData: maximum input size (${MAX_VALUE_DATA_SIZE}) exceeded`
      )
    )
  }

  return Result.succeed({
    map: value.entries.map(({ policy, tokens }) => ({
      k: { bytes: policy },
      v: {
        map: tokens.map(({ name, quantity }) => ({
          k: { bytes: name },
          v: { int: quantity }
        }))
      }
    }))
  })
}

export function assetValueFromData(
  data: Data.Data
): Result.Result<AssetValue, AssetValueError> {
  if (!("map" in data)) {
    return Result.fail(new AssetValueError("unValueData: non-Map constructor"))
  }

  const entries: AssetValuePolicy[] = []

  for (const { k: policyData, v: tokensData } of data.map) {
    if (!("bytes" in policyData)) {
      return Result.fail(new AssetValueError("unValueData: non-B constructor"))
    }

    if (!("map" in tokensData)) {
      return Result.fail(
        new AssetValueError("unValueData: non-Map constructor")
      )
    }

    const tokens: AssetValueToken[] = []

    for (const { k: nameData, v: quantityData } of tokensData.map) {
      if (!("bytes" in nameData)) {
        return Result.fail(
          new AssetValueError("unValueData: non-B constructor")
        )
      }

      if (!("int" in quantityData)) {
        return Result.fail(
          new AssetValueError("unValueData: non-I constructor")
        )
      }

      tokens.push({ name: nameData.bytes, quantity: quantityData.int })
    }

    entries.push({ policy: policyData.bytes, tokens })
  }

  return makeAssetValue(entries, "unValueData")
}

export function scaleAssetValue(
  scalar: bigint,
  value: AssetValue
): Result.Result<AssetValue, AssetValueError> {
  if (scalar == 0n) {
    return Result.succeed(emptyAssetValue)
  }

  const entries = value.entries.map(({ policy, tokens }) => ({
    policy,
    tokens: tokens.map(({ name, quantity }) => ({
      name,
      quantity: scalar * quantity
    }))
  }))

  return makeAssetValue(entries, "scaleValue")
}

export type Pair = {
  readonly first: Value
  readonly second: Value
}

export const Pair = Schema.Struct({
  first: SuspendedValue,
  second: SuspendedValue
})

export function isPair(v: Value): v is Pair {
  return typeof v == "object" && v != null && "first" in v
}

export const Bls12_381_G1Element = Schema.Struct({
  g1Element: Schema.Tuple([Schema.BigInt, Schema.BigInt, Schema.BigInt])
})
export type Bls12_381_G1Element = typeof Bls12_381_G1Element.Type
const Fp2 = Schema.Tuple([Schema.BigInt, Schema.BigInt])
const Fp6 = Schema.Tuple([Fp2, Fp2, Fp2])
export const Bls12_381_G2Element = Schema.Struct({ g2Element: Fp6 })
export type Bls12_381_G2Element = typeof Bls12_381_G2Element.Type
export const Bls12_381_MlResult = Schema.Struct({
  mlResult: Schema.Tuple([Fp6, Fp6])
})
export type Bls12_381_MlResult = typeof Bls12_381_MlResult.Type

/**
 * TODO: add Bls values
 */
export type Value =
  | Array
  | AssetValue
  | Bool
  | ByteArray
  | Data$
  | Int
  | List
  | Pair
  | String
  | Unit
  | Bls12_381_G1Element
  | Bls12_381_G2Element
  | Bls12_381_MlResult

/**
 * TODO: add Bls values
 */
export const Value = Schema.Union([
  Array,
  AssetValue,
  Bool,
  ByteArray,
  Data$,
  Int,
  List,
  Pair,
  String,
  Unit,
  Bls12_381_G1Element,
  Bls12_381_G2Element,
  Bls12_381_MlResult
])

export function flatSize(v: Value): number {
  if (isArray(v)) {
    const nItemTypeBits = v.itemType.length
    return (
      10 +
      nItemTypeBits +
      v.items.reduce((prev, item) => flatSize(item) - nItemTypeBits + prev, 0)
    )
  } else if (isAssetValue(v)) {
    let size = 5

    for (const { policy, tokens } of v.entries) {
      size += 1 + Flat.bytesSize(policy.length) - 4 + 1

      for (const { name, quantity } of tokens) {
        size += 1 + Flat.bytesSize(name.length) - 4 + Flat.intSize(quantity) - 4
      }
    }

    return size
  } else if (typeof v == "boolean") {
    return 5
  } else if (v === null) {
    return 4
  } else if (v instanceof Uint8Array) {
    return Flat.bytesSize(v.length)
  } else if (typeof v === "string") {
    return Flat.bytesSize(Utf8.encode(v).length)
  } else if (typeof v === "bigint") {
    return Flat.intSize(v)
  } else if ("data" in v) {
    return Flat.bytesSize(Data.encode(v.data).length)
  } else if ("first" in v) {
    // 16 additional type bits on top of first and second bits
    return 16 + flatSize(v.first) + flatSize(v.second)
  } else if ("items" in v) {
    const nItemTypeBits = v.itemType.length
    return (
      10 +
      nItemTypeBits +
      v.items.reduce((prev, item) => flatSize(item) - nItemTypeBits + prev, 0)
    )
  } else if ("g1Element" in v) {
    return Flat.bytesSize(48)
  } else if ("g2Element" in v) {
    return Flat.bytesSize(96)
  } else if ("mlResult" in v) {
    return Flat.bytesSize(576)
  } else {
    throw new Error(
      `unhandled value kind in Uplc.Value.flatSize() (got: ${v as unknown as any})`
    )
  }
}

export function memSize(v: Value): number {
  if (isArray(v)) {
    return v.items.length
  } else if (isAssetValue(v)) {
    return v.totalSize
  } else if (typeof v == "boolean" || v === null) {
    return 1
  } else if (v instanceof Uint8Array) {
    return Data.memSizeOfByteArray(v)
  } else if (typeof v === "string") {
    return v.length
  } else if (typeof v === "bigint") {
    return Data.memSizeOfInt(v) // TODO: should ZigZag encoding be taken into account here?
  } else if ("data" in v) {
    return Data.memSize(v.data)
  } else if ("first" in v) {
    return memSize(v.first) + memSize(v.second)
  } else if ("items" in v) {
    return v.items.reduce((prev, item) => prev + memSize(item), 0)
  } else if ("g1Element" in v) {
    return 18
  } else if ("g2Element" in v) {
    return 36
  } else if ("mlResult" in v) {
    return 72
  } else {
    throw new Error(
      `unhandled value kind in Uplc.Value.memSize() (got: ${v as unknown as any})`
    )
  }
}

/**
 * Doesn't include type bits
 * Simple recursive algorithm (containers are expected to be that big anyway)
 * @param v
 * @param w
 */
export const toFlat =
  (w: Flat.Writer) =>
  (v: Value): void => {
    if (isArray(v)) {
      v.items.forEach((item) => {
        w.writeListCons()
        toFlat(w)(item)
      })
      w.writeListNil()
    } else if (isAssetValue(v)) {
      v.entries.forEach(({ policy, tokens }) => {
        w.writeListCons()
        w.writeBytes(toArray(policy))
        tokens.forEach(({ name, quantity }) => {
          w.writeListCons()
          w.writeBytes(toArray(name))
          w.writeInt(ZigZag.toUnsigned(quantity))
        })
        w.writeListNil()
      })
      w.writeListNil()
    } else if (typeof v == "boolean") {
      w.writeBool(v)
    } else if (v === null) {
      // doesn't do anything, handled by type bits
    } else if (v instanceof Uint8Array) {
      w.writeBytes(toArray(v))
    } else if (typeof v == "string") {
      w.writeBytes(toArray(Utf8.encode(v)))
    } else if (typeof v == "bigint") {
      // assumes the number is signed
      w.writeInt(ZigZag.toUnsigned(v))
    } else if ("data" in v) {
      w.writeBytes(Data.encode(v.data))
    } else if ("first" in v) {
      toFlat(w)(v.first)
      toFlat(w)(v.second)
    } else if ("items" in v) {
      v.items.forEach((item) => {
        w.writeListCons()
        toFlat(w)(item)
      })

      w.writeListNil()
    } else if ("g1Element" in v) {
      w.writeBytes(toArray(Bls12_381.encodeG1(tupleToG1(v.g1Element))))
    } else if ("g2Element" in v) {
      w.writeBytes(toArray(Bls12_381.encodeG2(tupleToG2(v.g2Element))))
    } else if ("mlResult" in v) {
      w.writeBytes(encodeMlResult(v.mlResult))
    } else {
      throw new Error(
        `unhandled value kind in Uplc.Value.toFlat() (got: ${v as unknown as any})`
      )
    }
  }

type TypeDecodingError = Error
type ValueDecodingError = Error
type ValueDecoder = () => Result.Result<Value, ValueDecodingError>

/**
 * Simple recursive function which return a lazy decoder
 */
const makeTypedDecoder = (
  r: Flat.Reader,
  typeList: number[]
): Result.Result<ValueDecoder, TypeDecodingError> =>
  Result.gen(function* () {
    const type = typeList.shift()

    if (type === undefined) {
      return yield* Result.fail(new Error("empty type list"))
    }

    switch (type) {
      case 0: // signed Integer
        return () => Result.succeed(ZigZag.toSigned(r.readInt()))
      case 1: // bytearray
        return () => Result.succeed(toUint8Array(r.readBytes()))
      case 2: // utf-8 string
        return () =>
          Utf8.decode(r.readBytes()).pipe(
            Result.mapError((e) => new Error(e.message))
          )
      case 3: // unit
        return () => Result.succeed(null)
      case 4: // boolean
        return () => Result.succeed(r.readBool())
      case 5:
      case 6:
      case 12:
        return yield* Result.fail(
          new Error("unexpected type tag without type application")
        )
      case 7: {
        const containerType = typeList.shift()

        if (containerType === undefined) {
          return yield* Result.fail(
            new Error("expected nested type for container")
          )
        }

        switch (containerType) {
          case 5: {
            return yield* makeTypedListDecoder(r, typeList)
          }
          case 12: {
            return yield* makeTypedArrayDecoder(r, typeList)
          }
          case 7: {
            const nestedContainerType = typeList.shift()

            if (nestedContainerType === undefined) {
              return yield* Result.fail(
                new Error("expected nested type for container")
              )
            } else if (nestedContainerType != 6) {
              return yield* Result.fail(
                new Error(
                  `unexpected nested container type tag (expected 6, got ${nestedContainerType})`
                )
              )
            }

            const firstReader = yield* makeTypedDecoder(r, typeList)
            const secondReader = yield* makeTypedDecoder(r, typeList)

            return () =>
              zipWith(firstReader(), secondReader(), (first, second) => ({
                first,
                second
              }))
          }
          default:
            return yield* Result.fail(
              new Error(`unexpected container type tag ${containerType}`)
            )
        }
      }
      case 8:
        return () =>
          Data.decode(r.readBytes()).pipe(
            Result.map((d) => ({ data: d })),
            Result.mapError((e) => new Error(e.message))
          )
      case 9:
        return () =>
          Bls12_381.decodeG1(toUint8Array(r.readBytes())).pipe(
            Result.map((p) => ({ g1Element: g1ToTuple(p) })),
            Result.mapError((e) => new Error(e.message))
          )
      case 10:
        return () =>
          Bls12_381.decodeG2(toUint8Array(r.readBytes())).pipe(
            Result.map((p) => ({ g2Element: g2ToTuple(p) })),
            Result.mapError((e) => new Error(e.message))
          )
      case 11:
        return () => decodeMlResult(r.readBytes())
      case 13:
        return () => {
          const entries = r.readList(() => {
            const policy = toUint8Array(r.readBytes())
            const tokens = r.readList(() => ({
              name: toUint8Array(r.readBytes()),
              quantity: ZigZag.toSigned(r.readInt())
            }))

            return { policy, tokens }
          })

          return makeAssetValue(entries, "Value Flat decoder")
        }
      default:
        return yield* Result.fail(
          new Error(`unhandled value type ${type.toString()}`)
        )
    }
  })

function makeTypedListDecoder(
  r: Flat.Reader,
  itemTypeList: number[]
): Result.Result<ValueDecoder, TypeDecodingError> {
  const itemTypeParts = Result.all(
    itemTypeList.map((x) => Bits.fromByte(x, 4, false))
  )

  if (Result.isFailure(itemTypeParts)) {
    return Result.fail(itemTypeParts.failure)
  }

  const itemType = itemTypeParts.success.join("1") as Type.Type
  const itemDecoder = makeTypedDecoder(r, itemTypeList)

  if (Result.isFailure(itemDecoder)) {
    return Result.fail(itemDecoder.failure)
  }

  return Result.succeed(() => {
    const items: Value[] = []

    while (r.readBool()) {
      const item = itemDecoder.success()

      if (item._tag == "Failure") {
        return Result.fail(item.failure)
      }

      items.push(item.success)
    }

    return Result.succeed({ items, itemType })
  })
}

function makeTypedArrayDecoder(
  r: Flat.Reader,
  itemTypeList: number[]
): Result.Result<ValueDecoder, TypeDecodingError> {
  const itemTypeParts = Result.all(
    itemTypeList.map((x) => Bits.fromByte(x, 4, false))
  )

  if (Result.isFailure(itemTypeParts)) {
    return Result.fail(itemTypeParts.failure)
  }

  const itemType = itemTypeParts.success.join("1") as Type.Type
  const itemDecoder = makeTypedDecoder(r, itemTypeList)

  if (Result.isFailure(itemDecoder)) {
    return Result.fail(itemDecoder.failure)
  }

  return Result.succeed(() => {
    const items: Value[] = []

    while (r.readBool()) {
      const item = itemDecoder.success()

      if (Result.isFailure(item)) {
        return Result.fail(item.failure)
      }

      items.push(item.success)
    }

    return Result.succeed({ _tag: "Array", items, itemType })
  })
}
/**
 * Mutates the Flat.Reader
 * Takes the type bits into account
 * @param r
 */
export const decode = (r: Flat.Reader): Result.Result<Value, Error> =>
  Result.gen(function* () {
    const typeList = r.readList((r) => r.readBits(4))

    const callback = yield* makeTypedDecoder(r, typeList)

    if (typeList.length != 0) {
      return yield* Result.fail(new Error("did not consume all type bits"))
    }

    return yield* callback()
  })

/**
 * Simple recursive algorithm
 * @param v
 * @returns
 */
export function toString(v: Value): string {
  if (isArray(v)) {
    return `[${v.items.map(toString).join(", ")}]`
  } else if (isAssetValue(v)) {
    return `[${v.entries
      .map(
        ({ policy, tokens }) =>
          `(#${Hex.encode(policy)}, [${tokens
            .map(
              ({ name, quantity }) =>
                `(#${Hex.encode(name)}, ${quantity.toString()})`
            )
            .join(", ")}])`
      )
      .join(", ")}]`
  } else if (typeof v == "boolean") {
    return v ? "true" : "false"
  } else if (v === null) {
    return "()"
  } else if (v instanceof Uint8Array) {
    return `#${Hex.encode(v)}`
  } else if (typeof v == "string") {
    return `"${v}"`
  } else if (typeof v == "bigint") {
    return v.toString()
  } else if ("data" in v) {
    return Data.toString(v.data)
  } else if ("first" in v) {
    return `(${toString(v.first)}, ${toString(v.second)})`
  } else if ("items" in v) {
    if (v.items.length == 0) {
      return `[]${Type.toString(v.itemType)}`
    } else {
      return `[${v.items.map(toString).join(", ")}]`
    }
  } else if ("g1Element" in v) {
    return `0x${Hex.encode(Bls12_381.encodeG1(tupleToG1(v.g1Element)))}`
  } else if ("g2Element" in v) {
    return `0x${Hex.encode(Bls12_381.encodeG2(tupleToG2(v.g2Element)))}`
  } else if ("mlResult" in v) {
    return `0x${Hex.encode(toUint8Array(encodeMlResult(v.mlResult)))}`
  } else {
    throw new Error(
      `unhandled value kind in Uplc.Value.toString() (got: ${v as unknown as any})`
    )
  }
}

export function toType(v: Value): Type.Type {
  if (isArray(v)) {
    return Type.Array(v.itemType)
  } else if (isAssetValue(v)) {
    return Type.Value
  } else if (typeof v == "boolean") {
    return Type.Bool
  } else if (v === null) {
    return Type.Unit
  } else if (v instanceof Uint8Array) {
    return Type.ByteArray
  } else if (typeof v == "string") {
    return Type.String
  } else if (typeof v == "bigint") {
    return Type.Int
  } else if ("data" in v) {
    return Type.Data
  } else if ("first" in v) {
    return Type.Pair(toType(v.first), toType(v.second))
  } else if ("items" in v) {
    return Type.List(v.itemType)
  } else if ("g1Element" in v) {
    return Type.Bls12_381_G1Element
  } else if ("g2Element" in v) {
    return Type.Bls12_381_G2Element
  } else if ("mlResult" in v) {
    return Type.Bls12_381_MlResult
  } else {
    throw new Error(
      `unhandled value kind in Uplc.Value.toType() (got: ${v as unknown as any})`
    )
  }
}

export function describeType(v: Value): string {
  return Type.toString(toType(v))
}

export function g1ToTuple(p: Bls12_381.G1): Bls12_381_G1Element["g1Element"] {
  return [p.x, p.y, p.z]
}

export function tupleToG1([
  x,
  y,
  z
]: Bls12_381_G1Element["g1Element"]): Bls12_381.G1 {
  return { x, y, z }
}

export function g2ToTuple(p: Bls12_381.G2): Bls12_381_G2Element["g2Element"] {
  return [p.x, p.y, p.z]
}

export function tupleToG2([
  x,
  y,
  z
]: Bls12_381_G2Element["g2Element"]): Bls12_381.G2 {
  return { x: [x[0], x[1]], y: [y[0], y[1]], z: [z[0], z[1]] }
}

function encodeFp48(x: bigint): number[] {
  const bytes = BigEndian.encode(x)

  while (bytes.length < 48) {
    bytes.unshift(0)
  }

  if (bytes.length != 48) {
    throw new Error("BLS field element doesn't fit in 48 bytes")
  }

  return bytes
}

function decodeFp48(bytes: number[]): Result.Result<bigint, Error> {
  return BigEndian.decode(bytes).pipe(
    Result.mapError((e) => new Error(e.message))
  )
}

function encodeFp2([x, y]: readonly [bigint, bigint]): number[] {
  return encodeFp48(x).concat(encodeFp48(y))
}

function encodeMlResult(mlResult: Bls12_381_MlResult["mlResult"]): number[] {
  const bytes: number[] = []

  for (const fp6 of mlResult) {
    for (const fp2 of fp6) {
      bytes.push(...encodeFp2(fp2))
    }
  }

  return bytes
}

function decodeMlResult(
  bytes: number[]
): Result.Result<Bls12_381_MlResult, Error> {
  if (bytes.length != 576) {
    return Result.fail(new Error(`expected 576 bytes for bls12_381_mlresult`))
  }

  let offset = 0
  const readFp2 = (): Result.Result<[bigint, bigint], Error> => {
    const x = decodeFp48(bytes.slice(offset, offset + 48))
    offset += 48
    const y = decodeFp48(bytes.slice(offset, offset + 48))
    offset += 48

    return zipWith(x, y, (x, y) => [x, y])
  }

  return Result.gen(function* () {
    return {
      mlResult: [
        [yield* readFp2(), yield* readFp2(), yield* readFp2()],
        [yield* readFp2(), yield* readFp2(), yield* readFp2()]
      ]
    }
  })
}
