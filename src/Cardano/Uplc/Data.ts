import {
  Effect,
  Option as EffectOption,
  Result,
  Schema,
  SchemaGetter,
  SchemaIssue
} from "effect"
import { Hex as HexEncoding } from "effect/encoding"
import * as Bytes from "../../Codecs/Bytes.js"
import * as Cbor from "../../Codecs/Cbor.js"
import {
  decode as decodeUtf8,
  encode as encodeUtf8
} from "../../Codecs/Utf8.js"
import { schemaTransform } from "../../SchemaTransform.js"

const SuspendedDataFromJSON = Schema.suspend(
  (): Schema.Codec<Data, DataJSON> => DataFromJSON
)

const SuspendedData = Schema.suspend((): Schema.Codec<Data, Data> => Data)

export const ByteArrayDataFromJSON = Schema.Struct({
  bytes: Schema.Uint8ArrayFromHex
})

export const ByteArrayData = Schema.Struct({
  bytes: Schema.Uint8Array
})

export type ByteArrayData = typeof ByteArrayData.Type

export type ByteArrayDataJSON = typeof ByteArrayDataFromJSON.Encoded

export function makeByteArrayData(
  bytes: string | number[] | Uint8Array
): ByteArrayData {
  return { bytes: Bytes.toUint8Array(bytes) }
}

/**
 * No need to serialize
 *
 * Cannot used Branded types due Schema issues.
 */
export const IntDataFromJSON = Schema.Struct({
  int: schemaTransform(Schema.Number.check(Schema.isInt()), Schema.BigInt, {
    decode: SchemaGetter.transform((n) => globalThis.BigInt(n)),
    encode: SchemaGetter.transform((n) => Number(n))
  })
})

export const IntData = Schema.Struct({
  int: Schema.BigInt
})

export type IntData = typeof IntData.Type

export type IntDataJSON = typeof IntDataFromJSON.Encoded

export function makeIntData(value: number | bigint): IntData {
  if (value === undefined) {
    throw new Error(`value undefined in Cardano.Uplc.Data.makeIntData()`)
  }

  if (Number.isNaN(value)) {
    throw new Error(`value NaN in Cardano.Uplc.Data.makeIntData()`)
  }

  return { int: BigInt(value) }
}

export const ListDataFromJSON = Schema.Struct({
  list: Schema.Array(SuspendedDataFromJSON)
})

export const ListData = Schema.Struct({
  list: Schema.Array(SuspendedData)
})

/**
 * Must be defined explicitly to avoid circular reference problems
 */
export type ListData = {
  readonly list: ReadonlyArray<Data>
}

export type ListDataJSON = {
  readonly list: ReadonlyArray<DataJSON>
}

export function makeListData(items: readonly Data[]): ListData {
  return {
    list: items
  }
}

export const MapDataFromJSON = Schema.Struct({
  map: Schema.Array(
    Schema.Struct({
      k: SuspendedDataFromJSON,
      v: SuspendedDataFromJSON
    })
  )
})

export const MapData = Schema.Struct({
  map: Schema.Array(
    Schema.Struct({
      k: SuspendedData,
      v: SuspendedData
    })
  )
})

/**
 * Must be defined explicitly to avoid circular reference problems
 */
export type MapData = {
  readonly map: ReadonlyArray<{
    readonly k: Data
    readonly v: Data
  }>
}

export type MapDataJSON = {
  readonly map: ReadonlyArray<{
    readonly k: DataJSON
    readonly v: DataJSON
  }>
}

export function makeMapData(entries: [Data, Data][]): MapData {
  return {
    map: entries.map(([k, v]) => ({ k, v }))
  }
}

export const ConstrDataFromJSON = Schema.Struct({
  constructor: Schema.Number,
  fields: Schema.Array(SuspendedDataFromJSON)
})

export const ConstrData = Schema.Struct({
  constructor: Schema.Number,
  fields: Schema.Array(SuspendedData)
})

/**
 * Must be defined explicitly to avoid circular reference problems
 */
export type ConstrData = {
  readonly constructor: number
  readonly fields: ReadonlyArray<Data>
}

export type ConstrDataJSON = {
  readonly constructor: number
  readonly fields: ReadonlyArray<DataJSON>
}

export function makeConstrData(
  tag: bigint | number,
  fields: Data[]
): ConstrData {
  return {
    constructor: Number(tag),
    fields
  }
}

export const DataFromJSON = Schema.Union([
  ByteArrayDataFromJSON,
  IntDataFromJSON,
  ListDataFromJSON,
  MapDataFromJSON,
  ConstrDataFromJSON
])

export const Data = Schema.Union([
  ByteArrayData,
  IntData,
  ListData,
  MapData,
  ConstrData
])

/**
 * Must be defined explicitly to avoid circular reference problems
 */
export type Data = ByteArrayData | ConstrData | IntData | ListData | MapData

export type DataJSON =
  | ByteArrayDataJSON
  | ConstrDataJSON
  | IntDataJSON
  | ListDataJSON
  | MapDataJSON

/**
 * Simple recursive CBOR decoder
 * @param bytes
 * @returns
 */
export const decode = (bytes: Bytes.BytesLike): Cbor.DecodeResult<Data> => {
  const stream = Bytes.makeStream(bytes)

  if (Cbor.isList(stream)) {
    return Cbor.decodeList(decode)(stream).pipe(Result.map(makeListData))
  } else if (Cbor.isBytes(stream)) {
    return Cbor.decodeBytes(stream).pipe(Result.map(makeByteArrayData))
  } else if (Cbor.isMap(stream)) {
    return Cbor.decodeMap(decode, decode)(stream).pipe(Result.map(makeMapData))
  } else if (Cbor.isConstr(stream)) {
    return Cbor.decodeConstr(decode)(stream).pipe(
      Result.map(([tag, fields]) => makeConstrData(tag, fields))
    )
  } else {
    return Cbor.decodeInt(stream).pipe(Result.map(makeIntData))
  }
}

/**
 * Simple recursive CBOR encoder
 * @param data
 * @returns
 */
export function encode(data: Data): number[] {
  if ("bytes" in data) {
    return Cbor.encodeBytes(data.bytes.slice(), true)
  } else if ("fields" in data) {
    return Cbor.encodeConstr(data.constructor, data.fields.map(encode))
  } else if ("int" in data) {
    return Cbor.encodeInt(data.int)
  } else if ("list" in data) {
    return Cbor.encodeList(data.list.map(encode))
  } else if ("map" in data) {
    return Cbor.encodeMap(data.map.map(({ k, v }) => [encode(k), encode(v)]))
  } else {
    throw new Error("Unrecognized Uplc.Data type")
  }
}

export function equals(a: Data, b: Data): boolean {
  if ("bytes" in a && "bytes" in b) {
    return Bytes.compare(a.bytes, b.bytes) == 0
  } else if ("fields" in a && "fields" in b) {
    return (
      a.constructor == b.constructor &&
      a.fields.length == b.fields.length &&
      a.fields.every((item, i) => equals(item, b.fields[i]))
    )
  } else if ("int" in a && "int" in b) {
    return a.int == b.int
  } else if ("list" in a && "list" in b) {
    return (
      a.list.length == b.list.length &&
      a.list.every((item, i) => equals(item, b.list[i]))
    )
  } else if ("map" in a && "map" in b) {
    return (
      a.map.length == b.map.length &&
      a.map.every(
        ({ k, v }, i) => equals(k, b.map[i].k) && equals(v, b.map[i].v)
      )
    )
  } else {
    return false
  }
}

export const NODE_MEM_SIZE = 4

/**
 * Simple recursive algorithm
 * @param data
 * @returns
 */
export function memSize(data: Data): number {
  if ("bytes" in data) {
    return NODE_MEM_SIZE + memSizeOfByteArray(data.bytes)
  } else if ("fields" in data) {
    return data.fields.reduce(
      (prev, field) => prev + memSize(field),
      NODE_MEM_SIZE
    )
  } else if ("int" in data) {
    return NODE_MEM_SIZE + memSizeOfInt(data.int)
  } else if ("list" in data) {
    return data.list.reduce((prev, item) => prev + memSize(item), NODE_MEM_SIZE)
  } else if ("map" in data) {
    return data.map.reduce(
      (prev, { k, v }) => prev + memSize(k) + memSize(v),
      NODE_MEM_SIZE
    )
  } else {
    throw new Error("Unrecognized Uplc.Data type")
  }
}

/**
 * Calculates the mem size of a byte array without the DATA_NODE overhead.
 * @param bytes
 * @returns
 */
export function memSizeOfByteArray(
  bytes: string | readonly number[] | Uint8Array
): number {
  const n = Bytes.toArray(bytes).length

  if (n === 0) {
    return 1 // this is so annoying: haskell reference implementation says it should be 0, but current (20220925) testnet and mainnet settings say it's 1
  } else {
    return Math.floor((n - 1) / 8) + 1
  }
}

/**
 * Calculate the mem size of a integer (without the DATA_NODE overhead)
 * @param value
 * @returns
 */
export function memSizeOfInt(value: bigint) {
  if (value == 0n) {
    return 1
  } else {
    const abs = value > 0n ? value : -value

    return Math.floor(log2i(abs) / 64) + 1
  }
}

/**
 * Math.log2 truncates, but we need a rounding down version
 * @param x positive number
 * @returns
 */
export function log2i(x: bigint): number {
  let p = 0

  while (x > 1n) {
    x >>= 1n
    p++
  }

  return p
}

const BigInt$ = schemaTransform(Data, Schema.BigInt, {
  decode: SchemaGetter.transformEffect((data) => {
    if ("int" in data) {
      return Effect.succeed(data.int)
    } else {
      return Effect.fail(
        new SchemaIssue.InvalidValue({ message: "expected IntData" }, data)
      )
    }
  }),
  encode: SchemaGetter.transformEffect((value) =>
    Effect.succeed({ int: value })
  )
})

export { BigInt$ as BigInt }

export const Int = schemaTransform(Data, Schema.Int, {
  decode: SchemaGetter.transformEffect((data) => {
    if ("int" in data) {
      return Effect.succeed(Number(data.int))
    } else {
      return Effect.fail(
        new SchemaIssue.InvalidValue({ message: "expected IntData" }, data)
      )
    }
  }),
  encode: SchemaGetter.transformEffect((value) => {
    if (!Number.isFinite(value)) {
      return Effect.fail(
        new SchemaIssue.InvalidValue({ message: "not finite" }, value)
      )
    }

    if (value % 1.0 != 0) {
      return Effect.fail(
        new SchemaIssue.InvalidValue({ message: "not an integer" }, value)
      )
    }

    return Effect.succeed({ int: BigInt(Math.round(value)) })
  })
})

export const Real = (decimals: number = 6) => {
  if (decimals < 0) {
    throw new Error("decimals can't be negative")
  }

  const precision = Math.pow(10, decimals)

  return schemaTransform(Data, Schema.Number, {
    decode: SchemaGetter.transformEffect((data) => {
      if ("int" in data) {
        return Effect.succeed(Number(data.int) / precision)
      } else {
        return Effect.fail(
          new SchemaIssue.InvalidValue({ message: "expected IntData" }, data)
        )
      }
    }),
    encode: SchemaGetter.transformEffect((value) => {
      if (!Number.isFinite(value)) {
        return Effect.fail(
          new SchemaIssue.InvalidValue({ message: "NaN" }, value)
        )
      }

      return Effect.succeed({ int: BigInt(Math.round(value * precision)) })
    })
  })
}

export const ByteArray = schemaTransform(Data, Schema.Uint8Array, {
  decode: SchemaGetter.transformEffect((data) => {
    if ("bytes" in data) {
      return Effect.succeed(data.bytes)
    } else {
      return Effect.fail(
        new SchemaIssue.InvalidValue(
          { message: "expected ByteArrayData" },
          data
        )
      )
    }
  }),
  encode: SchemaGetter.transformEffect((hex) => Effect.succeed({ bytes: hex }))
})

export const Hex = schemaTransform(Data, Schema.String, {
  decode: SchemaGetter.transformEffect((data) => {
    if ("bytes" in data) {
      return Effect.succeed(HexEncoding.encode(data.bytes))
    } else {
      return Effect.fail(
        new SchemaIssue.InvalidValue(
          { message: "expected ByteArrayData" },
          data
        )
      )
    }
  }),
  encode: SchemaGetter.transformEffect((hex) =>
    Effect.fromResult(HexEncoding.decode(hex)).pipe(
      Effect.map((bs) => ({ bytes: bs })),
      Effect.mapError(
        (_e) =>
          new SchemaIssue.InvalidValue({ message: "invalid Hex string" }, hex)
      )
    )
  )
})

export const Option = <SomeType>(
  someSchema: Schema.Codec<SomeType, typeof Data.Encoded>
) =>
  schemaTransform(Data, Schema.Option(someSchema), {
    decode: SchemaGetter.transformEffect(
      (data): Effect.Effect<EffectOption.Option<Data>, SchemaIssue.Issue> => {
        if ("fields" in data) {
          if (data.constructor == 0) {
            if (data.fields.length < 1) {
              return Effect.fail(
                new SchemaIssue.InvalidValue(
                  { message: "expected at least one field in ConstrData" },
                  data
                )
              )
            }

            return Effect.succeed(EffectOption.some(data.fields[0]))
          } else if (data.constructor == 1) {
            return Effect.succeed(EffectOption.none())
          } else {
            return Effect.fail(
              new SchemaIssue.InvalidValue(
                { message: "expected ConstrData with tag 0 or 1" },
                data
              )
            )
          }
        } else {
          return Effect.fail(
            new SchemaIssue.InvalidValue(
              { message: "expected ConstrData" },
              data
            )
          )
        }
      }
    ),
    encode: SchemaGetter.transformEffect((value) => {
      if (value._tag == "None") {
        return Effect.succeed({ constructor: 1, fields: [] })
      } else {
        return Effect.succeed({ constructor: 0, fields: [value.value] })
      }
    })
  })

const String$ = schemaTransform(Data, Schema.String, {
  decode: SchemaGetter.transformEffect((data) => {
    if ("bytes" in data) {
      return Effect.fromResult(decodeUtf8(data.bytes)).pipe(
        Effect.mapError((e) => {
          return new SchemaIssue.InvalidValue(
            { message: e.message },
            data.bytes
          )
        })
      )
    } else {
      return Effect.fail(
        new SchemaIssue.InvalidValue(
          { message: "expected ByteArrayData" },
          data
        )
      )
    }
  }),
  encode: SchemaGetter.transformEffect((s) =>
    Effect.succeed({ bytes: encodeUtf8(s) })
  )
})

export { String$ as String }

export const LiteralString = <T extends string>(value: T) => {
  const valueBytes = encodeUtf8(value)

  return schemaTransform(Data, Schema.Literal(value), {
    decode: SchemaGetter.transformEffect((data) => {
      if ("bytes" in data) {
        if (
          data.bytes.length == valueBytes.length &&
          data.bytes.every((b, i) => b == valueBytes[i])
        ) {
          return Effect.succeed(value)
        } else {
          return Effect.fail(
            new SchemaIssue.InvalidValue(
              { message: `expected '${value}'` },
              data
            )
          )
        }
      } else {
        return Effect.fail(
          new SchemaIssue.InvalidValue(
            { message: "expected ByteArrayData" },
            data
          )
        )
      }
    }),
    encode: SchemaGetter.transformEffect((s) =>
      Effect.succeed({ bytes: encodeUtf8(s) })
    )
  })
}

const Array$ = <ItemType, ContextType>(
  itemSchema: Schema.Codec<ItemType, typeof Data.Encoded, ContextType>
) =>
  schemaTransform(Data, Schema.Array(itemSchema), {
    decode: SchemaGetter.transformEffect((data) => {
      if ("list" in data) {
        return Effect.succeed(data.list)
      } else {
        return Effect.fail(
          new SchemaIssue.InvalidValue({ message: "expected ListData" }, data)
        )
      }
    }),
    encode: SchemaGetter.transformEffect((items) =>
      Effect.succeed({ list: items })
    )
  })

export { Array$ as Array }

export const PairArray = <KeyType, ValueType, KeyContextType, ValueContextType>(
  keySchema: Schema.Codec<KeyType, typeof Data.Encoded, KeyContextType>,
  valueSchema: Schema.Codec<ValueType, typeof Data.Encoded, ValueContextType>
) =>
  schemaTransform(Data, Schema.Array(Schema.Tuple([keySchema, valueSchema])), {
    decode: SchemaGetter.transformEffect((data) => {
      if ("map" in data) {
        return Effect.succeed(data.map.map(({ k, v }) => [k, v] as const))
      } else {
        return Effect.fail(
          new SchemaIssue.InvalidValue({ message: "expected MapData" }, data)
        )
      }
    }),
    encode: SchemaGetter.transformEffect((pairs) =>
      Effect.succeed({ map: pairs.map(([k, v]) => ({ k, v })) })
    )
  })

export const Struct = <
  FieldTypes extends { [fieldName: string]: Schema.Codec<any, Data> }
>(
  fields: FieldTypes
) =>
  schemaTransform(Data, Schema.Struct(fields), {
    decode: SchemaGetter.transformEffect((data) => {
      if ("list" in data) {
        return Effect.all(
          Object.entries(fields).map(([fieldName], i) => {
            if (i >= data.list.length) {
              return Effect.fail(
                new SchemaIssue.InvalidValue(
                  { message: `expected at least ${i + 1} entries in ListData` },
                  data
                )
              )
            }

            const itemData = data.list[i]

            return Effect.succeed([fieldName, itemData] as [string, Data])
          })
        ).pipe(Effect.map(Object.fromEntries))
      } else {
        return Effect.fail(
          new SchemaIssue.InvalidValue({ message: "expected ListData" }, data)
        )
      }
    }),
    encode: SchemaGetter.transformEffect((fields) =>
      Effect.succeed({ list: Object.values(fields) })
    )
  })

export const StructFromMap = <
  FieldTypes extends { [fieldName: string]: Schema.Codec<any, Data> }
>(
  fields: FieldTypes
) =>
  schemaTransform(Data, Schema.Struct(fields), {
    decode: SchemaGetter.transformEffect((data) => {
      if ("map" in data) {
        return Effect.all(
          Object.entries(fields).map(([fieldName]) => {
            const fieldNameBytes = encodeUtf8(fieldName)
            const pairData = data.map.find(
              ({ k }) =>
                "bytes" in k &&
                k.bytes.length == fieldNameBytes.length &&
                k.bytes.every((b, i) => b == fieldNameBytes[i])
            )

            if (!pairData) {
              return Effect.fail(
                new SchemaIssue.InvalidValue(
                  { message: `couldn't find field '${fieldName}' in MapData` },
                  data
                )
              )
            }

            return Effect.succeed([fieldName, pairData.v] as [string, Data])
          })
        ).pipe(Effect.map(Object.fromEntries))
      } else {
        return Effect.fail(
          new SchemaIssue.InvalidValue({ message: "expected MapData" }, data)
        )
      }
    }),
    encode: SchemaGetter.transformEffect((fields) =>
      Effect.succeed({
        map: Object.entries(fields).map(([key, field]) => ({
          k: { bytes: encodeUtf8(key) },
          v: field as Data
        }))
      })
    )
  })

export const EnumVariant = <
  FieldTypes extends { [fieldName: string]: Schema.Codec<any, Data, any, any> }
>(
  tag: number | bigint,
  fields: FieldTypes
) =>
  schemaTransform(Data, Schema.Struct(fields), {
    decode: SchemaGetter.transformEffect((data) => {
      if ("fields" in data) {
        if (data.constructor != Number(tag)) {
          return Effect.fail(
            new SchemaIssue.InvalidValue(
              { message: `expected ConstrData with constructor tag ${tag}` },
              data
            )
          )
        }

        return Effect.all(
          Object.entries(fields).map(([fieldName], i) => {
            if (i >= data.fields.length) {
              return Effect.fail(
                new SchemaIssue.InvalidValue(
                  {
                    message: `expected at least ${i + 1} entries in ConstrData`
                  },
                  data
                )
              )
            }

            const itemData = data.fields[i]

            return Effect.succeed([fieldName, itemData] as [string, Data])
          })
        ).pipe(Effect.map(Object.fromEntries))
      } else {
        return Effect.fail(
          new SchemaIssue.InvalidValue({ message: "expected ConstrData" }, data)
        )
      }
    }),
    // the encodedFields aren't necessarily in the correct order
    encode: SchemaGetter.transformEffect((encodedFields: Record<string, any>) =>
      Effect.succeed({
        constructor: Number(tag),
        fields: Object.keys(fields).map((key) => {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-return
          return encodedFields[key]
        })
      })
    )
  })

type EnumUnionTypeInternal<
  VariantName,
  VariantTypes extends {
    [variantName: string]: {
      [fieldName: string]: Schema.Codec<any, Data, any, any>
    }
  }
> = VariantName extends string
  ? { _tag: VariantName } & {
      [FieldName in keyof VariantTypes[VariantName]]: VariantTypes[VariantName][FieldName]["Type"]
    }
  : never
type EnumUnionType<
  VariantTypes extends {
    [variantName: string]: {
      [fieldName: string]: Schema.Codec<any, Data, any, any>
    }
  }
> = EnumUnionTypeInternal<keyof VariantTypes, VariantTypes>
type EnumUnionDataInternal<
  VariantName,
  VariantTypes extends {
    [variantName: string]: {
      [fieldName: string]: Schema.Codec<any, Data, any, any>
    }
  }
> = VariantName extends string
  ? { _tag: VariantName } & {
      [FieldName in keyof VariantTypes[VariantName]]: Data
    }
  : never
type EnumUnionData<
  VariantTypes extends {
    [variantName: string]: {
      [fieldName: string]: Schema.Codec<any, Data, any, any>
    }
  }
> = EnumUnionDataInternal<keyof VariantTypes, VariantTypes>

export const Enum = <
  VariantTypes extends {
    [variantName: string]: {
      [fieldName: string]: Schema.Codec<any, Data, any, any>
    }
  }
>(
  variants: VariantTypes
): Schema.Codec<EnumUnionType<VariantTypes>, Data> =>
  schemaTransform(
    Data,
    Schema.Union([
      ...Object.entries(variants).map(
        ([variantName, fieldSchemas]) =>
          Schema.TaggedStruct(
            variantName,
            fieldSchemas
          ) as unknown as Schema.Codec<
            EnumUnionType<VariantTypes>,
            EnumUnionData<VariantTypes>
          >
      )
    ]),
    {
      decode: SchemaGetter.transformEffect(
        (
          data
        ): Effect.Effect<EnumUnionData<VariantTypes>, SchemaIssue.Issue> => {
          if ("fields" in data) {
            const tag = data.constructor

            const variantName: keyof VariantTypes = Object.keys(variants)[tag]

            if ((variantName as string | undefined) == undefined) {
              return Effect.fail(
                new SchemaIssue.InvalidValue(
                  { message: `no variant defined for tag ${tag}` },
                  data
                )
              )
            }

            const fields = variants[variantName]

            return Effect.all(
              Object.entries(fields).map(([fieldName], i) => {
                if (i >= data.fields.length) {
                  return Effect.fail(
                    new SchemaIssue.InvalidValue(
                      {
                        message: `expected at least ${i + 1} entries in ConstrData of ${String(variantName)}`
                      },
                      data
                    )
                  )
                }

                const itemData = data.fields[i]

                return Effect.succeed([fieldName, itemData] as [string, Data])
              })
            ).pipe(
              Effect.map(
                (entries) =>
                  ({
                    _tag: variantName,
                    ...Object.fromEntries(entries)
                  }) as unknown as EnumUnionData<VariantTypes>
              )
            )
          } else {
            return Effect.fail(
              new SchemaIssue.InvalidValue(
                { message: "expected ConstrData" },
                data
              )
            )
          }
        }
      ),
      // the value fields aren't necessarily in the correct order
      encode: SchemaGetter.transformEffect((value) => {
        const variantName = value._tag

        const tag = Object.keys(variants).indexOf(String(variantName))

        const variant = variants[variantName]

        return Effect.succeed({
          constructor: tag,
          fields: Object.keys(variant).map((key) => value[key])
        })
      })
    }
  )

export const Bool = schemaTransform(
  Enum({
    False: {},
    True: {}
  }),
  Schema.Boolean,
  {
    decode: SchemaGetter.transform(({ _tag }) => _tag == "True"),
    encode: SchemaGetter.transform((b) => ({
      _tag: b ? ("True" as const) : ("False" as const)
    }))
  }
)

const TimeInTimeRange = schemaTransform(
  Enum({
    NegativeInf: {},
    Finite: {
      value: Int
    },
    PositiveInf: {}
  }),
  Schema.Number,
  {
    decode: SchemaGetter.transform((time) => {
      if (time._tag == "NegativeInf") {
        return Number.NEGATIVE_INFINITY
      } else if (time._tag == "PositiveInf") {
        return Number.POSITIVE_INFINITY
      } else {
        return time.value
      }
    }),
    encode: SchemaGetter.transform((time) => {
      if (time === Number.NEGATIVE_INFINITY) {
        return { _tag: "NegativeInf" as const }
      } else if (time === Number.POSITIVE_INFINITY) {
        return { _tag: "PositiveInf" as const }
      } else {
        return { _tag: "Finite" as const, value: time }
      }
    })
  }
)

export const TimeRange = schemaTransform(
  EnumVariant(0, {
    start: EnumVariant(0, {
      startTime: TimeInTimeRange,
      includeStart: Bool
    }),
    end: EnumVariant(0, {
      endTime: TimeInTimeRange,
      includeEnd: Bool
    })
  }),
  Schema.Struct({
    start: Schema.Number,
    end: Schema.Number
  }),
  {
    decode: SchemaGetter.transform((data) => {
      return {
        start: data.start.startTime,
        end: data.end.endTime
      }
    }),
    encode: SchemaGetter.transform((timeRange) => {
      return {
        start: {
          startTime: timeRange.start,
          includeStart: true
        },
        end: {
          endTime: timeRange.end,
          includeEnd: true
        }
      }
    })
  }
)

export type TimeRange = typeof TimeRange.Type

/**
 * Simple recursive algorithm
 * @param d
 * @returns
 */
export function toString(d: Data) {
  if ("bytes" in d) {
    return `B #${HexEncoding.encode(d.bytes)}`
  } else if ("fields" in d) {
    const parts: string[] = d.fields.map(toString)
    return `Constr ${d.constructor}{${parts.join(", ")}}`
  } else if ("int" in d) {
    return `I ${d.int}`
  } else if ("list" in d) {
    const parts: string[] = d.list.map(toString)
    return `List [${parts.join(", ")}]`
  } else if ("map" in d) {
    const parts: string[] = d.map.map(
      ({ k, v }) => `(${toString(k)}, ${toString(v)})`
    )
    return `Map [${parts.join(", ")}]`
  } else {
    throw new Error("unhandled UplcData type")
  }
}
