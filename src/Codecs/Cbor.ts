import { Data, Result, Schema } from "effect"
import { zipWith } from "../ResultZipWith.js"
import * as BigEndian from "./BigEndian.js"
import * as Bytes from "./Bytes.js"
import * as Float from "./Float.js"
import * as Utf8 from "./Utf8.js"

/**
 * Schema that the checks that the Hex encoding is valid, and signals that the content should be decoded using Cbor
 */
export const HexEncodedCbor = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^(?:[0-9a-fA-F]{2})+$/, {
      message: "Expected an even-length hex encoded CBOR string"
    })
  )
).annotate({
  description: "Hex encoded CBOR bytes"
})

export type Decoder<T> = (
  stream: Bytes.Stream
) => Result.Result<T, Bytes.EndOfStreamError | DecodeError>

export type IndexedDecoder<T> = (
  stream: Bytes.Stream,
  index: number
) => Result.Result<T, Bytes.EndOfStreamError | DecodeError>

export type DecodeResult<T> = Result.Result<
  T,
  Bytes.EndOfStreamError | DecodeError
>

export type PeekResult<T> = Result.Result<T, Bytes.EndOfStreamError>

const FALSE_BYTE = 244 // m = 7, n = 20
const TRUE_BYTE = 245 // m = 7, n = 21

export class DecodeError extends Data.TaggedError("Cbor.DecodeError")<{
  message: string
}> {
  constructor(_stream: Bytes.Stream, message: string) {
    super({ message: message })
  }
}

/**
 * Decodes a CBOR encoded `boolean`.
 * Throws an error if the next element in bytes isn't a `boolean`.
 * @param bytes
 * @returns
 */
export const decodeBool = (bytes: Bytes.BytesLike): DecodeResult<boolean> => {
  const stream = Bytes.makeStream(bytes)

  return stream.shiftOne().pipe(
    Result.flatMap((b) => {
      if (b == TRUE_BYTE) {
        return Result.succeed(true)
      } else if (b == FALSE_BYTE) {
        return Result.succeed(false)
      } else {
        return Result.fail(
          new DecodeError(stream, "unexpected non-boolean cbor object")
        )
      }
    })
  )
}

/**
 * Encodes a `boolean` into its CBOR representation.
 * @param b
 * @returns
 */
export function encodeBool(b: boolean): number[] {
  if (b) {
    return [TRUE_BYTE]
  } else {
    return [FALSE_BYTE]
  }
}

/**
 * @param bytes
 * @returns
 */
export const isBool = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == FALSE_BYTE || head.success == TRUE_BYTE
}

const decodeIndefBytes = (stream: Bytes.Stream): DecodeResult<number[]> =>
  Result.gen(function* () {
    yield* stream.shiftOne()

    // multiple chunks

    let res: number[] = []

    let next = yield* stream.peekOne()

    while (next != 255) {
      const [, n] = yield* decodeDefHead(stream)

      if (n > 64n) {
        return yield* Result.fail(
          new DecodeError(stream, "Bytearray chunk too large")
        )
      }

      const chunk = yield* stream.shiftMany(Number(n))

      res = res.concat(chunk)

      next = yield* stream.peekOne()
    }

    const last = yield* stream.shiftOne()

    if (last != 255) {
      return yield* Result.fail(
        new DecodeError(stream, "invalid indef bytes termination byte")
      )
    }

    return res
  })

const decodeDefBytes = (stream: Bytes.Stream): DecodeResult<number[]> =>
  decodeDefHead(stream).pipe(
    Result.flatMap(([m, n]): DecodeResult<number[]> => {
      if (m != 2) {
        return Result.fail(new DecodeError(stream, "Invalid def bytes"))
      }

      return stream.shiftMany(Number(n))
    })
  )

/**
 * Unwraps a CBOR encoded list of bytes
 * @param bytes
 * cborbytes, mutated to form remaining
 * @returns byteArray
 */
export const decodeBytes = (bytes: Bytes.BytesLike): DecodeResult<number[]> => {
  const stream = Bytes.makeStream(bytes)

  if (isIndefBytes(bytes)) {
    return decodeIndefBytes(stream)
  } else {
    return decodeDefBytes(stream)
  }
}

/**
 * Wraps a list of bytes using CBOR. Optionally splits the bytes into chunks.
 * @example
 * bytesToHex(Cbor.encodeBytes("4d01000033222220051200120011")) == "4e4d01000033222220051200120011"
 * @param bytes
 * @param splitIntoChunks
 * @returns
 * cbor bytes
 */
export function encodeBytes(
  bs: string | readonly number[] | Uint8Array,
  splitIntoChunks: boolean = false
): number[] {
  const bytes = Bytes.toArray(bs).slice()

  if (bytes.length <= 64 || !splitIntoChunks) {
    const head = encodeDefHead(2, BigInt(bytes.length))
    return head.concat(bytes)
  } else {
    let res = encodeIndefHead(2)

    while (bytes.length > 0) {
      const chunk = bytes.splice(0, 64)

      res = res.concat(encodeDefHead(2, BigInt(chunk.length))).concat(chunk)
    }

    res.push(255)

    return res
  }
}

/**
 * @param bytes
 * @returns
 */
export const isBytes = (bytes: Bytes.BytesLike): boolean => {
  const m = peekMajorType(bytes)

  if (Result.isFailure(m)) {
    return false
  }

  return m.success == 2
}

/**
 * @param bytes
 * @returns
 */
export const isDefBytes = (bytes: Bytes.BytesLike): boolean => {
  const stream = Bytes.makeStream(bytes)

  const m = peekMajorType(stream)

  if (Result.isFailure(m)) {
    return false
  }

  const n = stream.peekOne()

  if (Result.isFailure(n)) {
    return false
  }

  return m.success == 2 && n.success != 2 * 32 + 31
}

/**
 * @param bytes
 * @returns
 */
export const isIndefBytes = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == 2 * 32 + 31
}

/**
 * The homogenous field type case is used by the uplc ConstrData (undetermined number of UplcData items)
 * @template Decoders
 * Note: the conditional tuple check loses the tupleness if we just check against array, hence first we check against a tuple, and then an array (needed for the empty case)
 * @param fieldDecoder
 * Array for heterogenous item types, single function for homogenous item types
 * @returns
 */
export const decodeConstr =
  <
    Decoders extends
      | [Decoder<any>, ...Decoder<any>[]]
      | Array<Decoder<any>>
      | Decoder<any>
  >(
    fieldDecoder: Decoders extends [Decoder<any>, ...Decoder<any>[]]
      ? [...Decoders]
      : Decoders extends Array<any>
        ? [...Decoders]
        : Decoders
  ) =>
  (
    bytes: Bytes.BytesLike
  ): DecodeResult<
    [
      number,
      Decoders extends Array<any>
        ? {
            [D in keyof Decoders]: Decoders[D] extends Decoder<infer T>
              ? T
              : never
          }
        : Decoders extends Decoder<infer T>
          ? T[]
          : never
    ]
  > =>
    Result.gen(function* () {
      const stream = Bytes.makeStream(bytes)

      const tag = yield* decodeConstrTag(stream)

      const res: any[] = yield* decodeList(
        (itemStream: Bytes.Stream, i: number) => {
          if (Array.isArray(fieldDecoder)) {
            const decoder: Decoder<any> | undefined = fieldDecoder[i]

            if (decoder === undefined) {
              return Result.fail(
                new DecodeError(
                  stream,
                  `expected ${fieldDecoder.length} fields, got more than ${i}`
                )
              )
            }

            return decoder(itemStream)
          } else {
            return fieldDecoder(itemStream)
          }
        }
      )(stream)

      if (Array.isArray(fieldDecoder)) {
        if (res.length < fieldDecoder.length) {
          return yield* Result.fail(
            new DecodeError(
              stream,
              `expected ${fieldDecoder.length} fields, only got ${res.length}`
            )
          )
        }
      }

      return [tag, res] as [
        number,
        Decoders extends Array<any>
          ? {
              [D in keyof Decoders]: Decoders[D] extends Decoder<infer T>
                ? T
                : never
            }
          : Decoders extends Decoder<infer T>
            ? T[]
            : never
      ]
    })

/**
 * @param bytes
 * @returns
 */
export const decodeConstrLazy = (
  bytes: Bytes.BytesLike
): DecodeResult<[number, <T>(itemDecoder: Decoder<T>) => DecodeResult<T>]> => {
  const stream = Bytes.makeStream(bytes)

  return zipWith(
    decodeConstrTag(stream),
    decodeListLazy(bytes),
    (tag, decodeField) => [tag, decodeField] as [number, any]
  )
}

/**
 * @param bytes
 * @returns
 */
const decodeConstrTag = (bytes: Bytes.BytesLike): DecodeResult<number> => {
  const stream = Bytes.makeStream(bytes)

  // constr
  const head = decodeDefHead(stream)

  if (Result.isFailure(head)) {
    return Result.fail(head.failure)
  }

  const [m, n] = head.success

  if (m != 6) {
    return Result.fail(new DecodeError(stream, "Unexpected constr tag head"))
  }

  if (n < 102n) {
    return Result.fail(
      new DecodeError(stream, `unexpected encoded constr tag ${n}`)
    )
  } else if (n == 102n) {
    const check = decodeDefHead(stream)

    if (Result.isFailure(check)) {
      return Result.fail(check.failure)
    }

    const [mCheck, nCheck] = check.success

    if (mCheck != 4 || nCheck != 2n) {
      return Result.fail(
        new DecodeError(stream, "Unexpected constr tag nested head")
      )
    }

    return decodeInt(stream).pipe(Result.map(Number))
  } else if (n < 121n) {
    return Result.fail(
      new DecodeError(stream, `unexpected encoded constr tag ${n}`)
    )
  } else if (n <= 127n) {
    return Result.succeed(Number(n - 121n))
  } else if (n < 1280n) {
    return Result.fail(
      new DecodeError(stream, `unexpected encoded constr tag ${n}`)
    )
  } else if (n <= 1400n) {
    return Result.succeed(Number(n - 1280n + 7n))
  } else {
    return Result.fail(
      new DecodeError(stream, `unexpected encoded constr tag ${n}`)
    )
  }
}

/**
 * Note: internally the indef list format is used if the number of fields is > 0, if the number of fields is 0 the def list format is used
 *   see [well-typed/cborg/serialise/src/Codec/Serialise/Class.hs](https://github.com/well-typed/cborg/blob/4bdc818a1f0b35f38bc118a87944630043b58384/serialise/src/Codec/Serialise/Class.hs#L181).
 * @param tag
 * @param fields
 * @returns
 */
export function encodeConstr(
  tag: number,
  fields: readonly number[][]
): number[] {
  return encodeConstrTag(tag).concat(encodeList(fields))
}

/**
 * Encode a constructor tag of a ConstrData type
 * @param tag
 * @returns
 * @throws
 * If the tag is negative or not a whole number
 */
function encodeConstrTag(tag: number): number[] {
  if (tag < 0 || tag % 1.0 != 0.0) {
    throw new Error("invalid tag")
  } else if (tag >= 0 && tag <= 6) {
    return encodeDefHead(6, 121n + BigInt(tag))
  } else if (tag >= 7 && tag <= 127) {
    return encodeDefHead(6, 1280n + BigInt(tag - 7))
  } else {
    return encodeDefHead(6, 102n)
      .concat(encodeDefHead(4, 2n))
      .concat(encodeInt(BigInt(tag)))
  }
}

/**
 * @param bytes
 * @returns
 */
export const isConstr = (bytes: Bytes.BytesLike): boolean => {
  const head = decodeDefHead(Bytes.makeStream(bytes).copy())

  if (Result.isFailure(head)) {
    return false
  }

  const [m, n] = head.success

  if (m != 6) {
    return false
  }

  return n == 102n || (n >= 121n && n <= 127n) || (n >= 1280n && n <= 1400n)
}

const FLOAT16_HEAD = 249
const FLOAT32_HEAD = 250
const FLOAT64_HEAD = 251

const decodeFloat16Body = (stream: Bytes.Stream): DecodeResult<number> =>
  stream.shiftMany(2).pipe(
    Result.flatMap(Float.decodeFloat16),
    Result.mapError((e) => {
      return e._tag == "EncodingError"
        ? new DecodeError(stream, `failed to decode float16 (${e.message})`)
        : e
    })
  )

const decodeFloat32Body = (stream: Bytes.Stream): DecodeResult<number> =>
  stream.shiftMany(4).pipe(
    Result.flatMap(Float.decodeFloat32),
    Result.mapError((e) => {
      return e._tag == "EncodingError"
        ? new DecodeError(stream, `failed to decode float32 (${e.message})`)
        : e
    })
  )

const decodeFloat64Body = (stream: Bytes.Stream): DecodeResult<number> =>
  stream.shiftMany(8).pipe(
    Result.flatMap(Float.decodeFloat64),
    Result.mapError((e) => {
      return e._tag == "EncodingError"
        ? new DecodeError(stream, `failed to decode float64 (${e.message})`)
        : e
    })
  )

/**
 * @param bytes
 * @returns
 */
export const decodeFloat = (bytes: Bytes.BytesLike): DecodeResult<number> => {
  const stream = Bytes.makeStream(bytes)

  return stream.shiftOne().pipe(
    Result.flatMap((head) => {
      switch (head) {
        case FLOAT16_HEAD:
          return decodeFloat16Body(stream)
        case FLOAT32_HEAD:
          return decodeFloat32Body(stream)
        case FLOAT64_HEAD:
          return decodeFloat64Body(stream)
        default:
          return Result.fail(new DecodeError(stream, "invalid float header"))
      }
    })
  )
}

/**
 * @param bytes
 * @returns
 */
export const decodeFloat16 = (bytes: Bytes.BytesLike): DecodeResult<number> => {
  const stream = Bytes.makeStream(bytes)

  return stream.shiftOne().pipe(
    Result.flatMap((head) => {
      if (head != FLOAT16_HEAD) {
        return Result.fail(new DecodeError(stream, "invalid Float16 header"))
      }

      return decodeFloat16Body(stream)
    })
  )
}

/**
 * @param bytes
 * @returns
 */
export const decodeFloat32 = (bytes: Bytes.BytesLike): DecodeResult<number> => {
  const stream = Bytes.makeStream(bytes)

  return stream.shiftOne().pipe(
    Result.flatMap((head) => {
      if (head != FLOAT32_HEAD) {
        return Result.fail(new DecodeError(stream, "invalid Float32 header"))
      }

      return decodeFloat32Body(stream)
    })
  )
}

/**
 * @param bytes
 * @returns
 */
export const decodeFloat64 = (bytes: Bytes.BytesLike): DecodeResult<number> => {
  const stream = Bytes.makeStream(bytes)

  return stream.shiftOne().pipe(
    Result.flatMap((head) => {
      if (head != FLOAT64_HEAD) {
        return Result.fail(new DecodeError(stream, "invalid Float64 header"))
      }

      return decodeFloat64Body(stream)
    })
  )
}

/**
 * @param f
 * @returns
 */
export function encodeFloat16(f: number): number[] {
  return [FLOAT16_HEAD].concat(Float.encodeFloat16(f))
}

/**
 * @param f
 * @returns
 */
export function encodeFloat32(f: number): number[] {
  return [FLOAT32_HEAD].concat(Float.encodeFloat32(f))
}

/**
 * @param f
 * @returns
 */
export function encodeFloat64(f: number): number[] {
  return [FLOAT64_HEAD].concat(Float.encodeFloat64(f))
}

/**
 * @param bytes
 * @returns
 */
export const isFloat = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return (
    head.success == FLOAT16_HEAD ||
    head.success == FLOAT32_HEAD ||
    head.success == FLOAT64_HEAD
  )
}

/**
 * @param bytes
 * @returns
 */
export const isFloat16 = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == FLOAT16_HEAD
}

/**
 * @param bytes
 * @returns
 */
export const isFloat32 = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == FLOAT32_HEAD
}

/**
 * @param bytes
 * @returns
 */
export const isFloat64 = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == FLOAT64_HEAD
}

/**
 * @param b0
 * @returns
 */
function decodeFirstHeadByte(b0: number): [number, number] {
  const m = Math.trunc(b0 / 32)
  const n0 = b0 % 32

  return [m, n0]
}

/**
 * @param bytes
 * @returns
 * [majorType, n]
 */
export const decodeDefHead = (
  bytes: Bytes.BytesLike
): DecodeResult<[number, bigint]> => {
  const stream = Bytes.makeStream(bytes)

  if (stream.isAtEnd()) {
    return Result.fail(new DecodeError(stream, "Empty CBOR head"))
  }

  const first = stream.shiftOne()

  if (Result.isFailure(first)) {
    return Result.fail(first.failure)
  }

  const [m, n0] = decodeFirstHeadByte(first.success)

  if (n0 <= 23) {
    return Result.succeed([m, BigInt(n0)])
  } else if (n0 == 24) {
    const l = decodeIntInternal(stream, 1)

    if (Result.isFailure(l)) {
      return Result.fail(l.failure)
    }

    return Result.succeed([m, l.success])
  } else if (n0 == 25) {
    if (m == 7) {
      return Result.fail(
        new DecodeError(
          stream,
          "Unexpected float16 (hint: decode float16 by calling decodeFloat16 directly)"
        )
      )
    }

    const n = decodeIntInternal(stream, 2)

    if (Result.isFailure(n)) {
      return Result.fail(n.failure)
    }

    return Result.succeed([m, n.success])
  } else if (n0 == 26) {
    if (m == 7) {
      return Result.fail(
        new DecodeError(
          stream,
          "Unexpected float32 (hint: decode float32 by calling decodeFloat32 directly)"
        )
      )
    }

    const n = decodeIntInternal(stream, 4)

    if (Result.isFailure(n)) {
      return Result.fail(n.failure)
    }

    return Result.succeed([m, n.success])
  } else if (n0 == 27) {
    if (m == 7) {
      return Result.fail(
        new DecodeError(
          stream,
          "Unexpected float64 (hint: decode float64 by calling decodeFloat64 directly)"
        )
      )
    }

    const n = decodeIntInternal(stream, 8)
    if (Result.isFailure(n)) {
      return Result.fail(n.failure)
    }

    return Result.succeed([m, n.success])
  } else if ((m == 2 || m == 3 || m == 4 || m == 5 || m == 7) && n0 == 31) {
    // head value 31 is used an indefinite length marker for 2,3,4,5,7 (never for 0,1,6)
    return Result.fail(
      new DecodeError(
        stream,
        `Unexpected header m=${m} n0=${n0} (expected def instead of indef)`
      )
    )
  } else {
    return Result.fail(new DecodeError(stream, "Bad CBOR header"))
  }
}

/**
 * @param m major type
 * @param n size parameter
 * @returns uint8 bytes
 * @throws
 * If n is out of range (i.e. very very large)
 */
export function encodeDefHead(m: number, n: number | bigint): number[] {
  if (n <= 23n) {
    return [32 * m + Number(n)]
  } else if (n >= 24n && n <= 255n) {
    return [32 * m + 24, Number(n)]
  } else if (n >= 256n && n <= 256n * 256n - 1n) {
    return [
      32 * m + 25,
      Number((BigInt(n) / 256n) % 256n),
      Number(BigInt(n) % 256n)
    ]
  } else if (n >= 256n * 256n && n <= 256n * 256n * 256n * 256n - 1n) {
    const e4 = BigEndian.encode(n)

    while (e4.length < 4) {
      e4.unshift(0)
    }
    return [32 * m + 26].concat(e4)
  } else if (
    n >= 256n * 256n * 256n * 256n &&
    n <= 256n * 256n * 256n * 256n * 256n * 256n * 256n * 256n - 1n
  ) {
    const e8 = BigEndian.encode(n)

    while (e8.length < 8) {
      e8.unshift(0)
    }
    return [32 * m + 27].concat(e8)
  } else {
    throw new Error("n out of range")
  }
}

/**
 * @param m
 * @returns
 */
export function encodeIndefHead(m: number): number[] {
  return [32 * m + 31]
}

/**
 * @param bytes
 * @returns
 */
export const peekMajorType = (bytes: Bytes.BytesLike): PeekResult<number> =>
  Bytes.makeStream(bytes)
    .peekOne()
    .pipe(Result.map((head) => Math.trunc(head / 32)))

/**
 * @param bytes
 * @returns
 */
export const peekMajorAndSimpleMinorType = (
  bytes: Bytes.BytesLike
): PeekResult<[number, number]> =>
  Bytes.makeStream(bytes).peekOne().pipe(Result.map(decodeFirstHeadByte))

/**
 * Decodes a CBOR encoded bigint integer.
 * @param bytes
 * @returns
 */
export const decodeInt = (bytes: Bytes.BytesLike): DecodeResult<bigint> => {
  const stream = Bytes.makeStream(bytes)

  return decodeDefHead(stream).pipe(
    Result.flatMap(([m, n]) => {
      if (m == 0) {
        return Result.succeed(n)
      } else if (m == 1) {
        return Result.succeed(-n - 1n)
      } else if (m == 6) {
        if (n == 2n) {
          return decodeIntInternal(stream)
        } else if (n == 3n) {
          return decodeIntInternal(stream).pipe(Result.map((x) => -x - 1n))
        } else {
          return Result.fail(new DecodeError(stream, `Unexpected tag m:${m}`))
        }
      } else {
        return Result.fail(new DecodeError(stream, `Unexpected tag m:${m}`))
      }
    })
  )
}

export const decodeIntAsNumber = (
  bytes: Bytes.BytesLike
): DecodeResult<number> => decodeInt(bytes).pipe(Result.map(Number))

const decodeIntInternal = (
  stream: Bytes.Stream,
  nBytes: number | undefined = undefined
): DecodeResult<bigint> => {
  return (
    nBytes === undefined ? decodeBytes(stream) : stream.shiftMany(nBytes)
  ).pipe(
    Result.flatMap(BigEndian.decode),
    Result.mapError((e) =>
      e._tag == "EncodingError"
        ? new DecodeError(
            stream,
            `failed to decode BigEndian int (${e.message})`
          )
        : e
    )
  )
}

/**
 * Encodes a bigint integer using CBOR.
 * @param n
 * @returns
 */
export function encodeInt(n: number | bigint): number[] {
  if (typeof n == "number") {
    return encodeInt(BigInt(n))
  } else if (n >= 0n && n <= (2n << 63n) - 1n) {
    return encodeDefHead(0, n)
  } else if (n >= 2n << 63n) {
    return encodeDefHead(6, 2).concat(encodeBytes(BigEndian.encode(n)))
  } else if (n <= -1n && n >= -(2n << 63n)) {
    return encodeDefHead(1, -n - 1n)
  } else {
    return encodeDefHead(6, 3).concat(encodeBytes(BigEndian.encode(-n - 1n)))
  }
}

/**
 * @param bytes
 * @returns
 */
export const isInt = (bytes: Bytes.BytesLike): boolean => {
  const mn0 = peekMajorAndSimpleMinorType(bytes)

  if (Result.isFailure(mn0)) {
    return false
  }

  const [m, n0] = mn0.success

  if (m == 0 || m == 1) {
    return true
  } else if (m == 6) {
    return n0 == 2 || n0 == 3
  } else {
    return false
  }
}

const decodeIndefList = <T>(
  stream: Bytes.Stream,
  itemDecoder: IndexedDecoder<T>
): DecodeResult<T[]> =>
  Result.gen(function* () {
    const res: T[] = []

    yield* stream.shiftOne()

    let i = 0
    while ((yield* stream.peekOne()) != 255) {
      res.push(yield* itemDecoder(stream, i))
      i++
    }

    const last = yield* stream.shiftOne()
    if (last != 255) {
      return yield* Result.fail(
        new DecodeError(stream, "Invalid def list head byte")
      )
    }

    return res
  })

const decodeDefList = <T>(
  stream: Bytes.Stream,
  itemDecoder: IndexedDecoder<T>
): DecodeResult<T[]> =>
  Result.gen(function* () {
    const res: T[] = []

    const [m, n] = yield* decodeDefHead(stream)

    if (m != 4) {
      return yield* Result.fail(
        new DecodeError(stream, "invalid def list head byte")
      )
    }

    for (let i = 0; i < Number(n); i++) {
      res.push(yield* itemDecoder(stream, i))
    }

    return res
  })

/**
 * Decodes a CBOR encoded list.
 * A decoder function is called with the bytes of every contained item (nothing is returning directly).
 * @template T
 * @param itemDecoder
 * @returns
 */
export const decodeList =
  <T>(
    itemDecoder: IndexedDecoder<T>
  ): ((bytes: Bytes.BytesLike) => DecodeResult<T[]>) =>
  (bytes: Bytes.BytesLike) => {
    const stream = Bytes.makeStream(bytes)

    if (isIndefList(stream)) {
      return decodeIndefList(stream, itemDecoder)
    } else {
      return decodeDefList(stream, itemDecoder)
    }
  }

const decodeIndefListLazy = (stream: Bytes.Stream) =>
  Result.gen(function* () {
    let i = 0
    let done = false

    yield* stream.shiftOne()

    if ((yield* stream.peekOne()) == 255) {
      yield* stream.shiftOne()
      done = true
    }

    const decodeItem = <T>(itemDecoder: IndexedDecoder<T>) =>
      Result.gen(function* () {
        if (done) {
          return yield* Result.fail(new DecodeError(stream, "end-of-list"))
        }

        const res = yield* itemDecoder(stream, i)

        i++

        if ((yield* stream.peekOne()) == 255) {
          yield* stream.shiftOne()
          done = true
        }

        return res
      })

    return decodeItem
  })

const decodeDefListLazy = (stream: Bytes.Stream) =>
  Result.gen(function* () {
    let i = 0
    let done = false

    const [m, n] = yield* decodeDefHead(stream)

    if (m != 4) {
      return yield* Result.fail(
        new DecodeError(stream, "Unexpected header major type")
      )
    }

    if (i >= n) {
      done = true
    }

    const decodeItem = <T>(itemDecoder: IndexedDecoder<T>): DecodeResult<T> =>
      Result.gen(function* () {
        if (done) {
          return yield* Result.fail(new DecodeError(stream, "end-of-list"))
        }

        const res = yield* itemDecoder(stream, i)

        i++

        if (i >= n) {
          done = true
        }

        return res
      })

    return decodeItem
  })

/**
 * @param bytes
 * @returns
 */
export const decodeListLazy = (
  bytes: Bytes.BytesLike
): DecodeResult<<T>(itemDecoder: IndexedDecoder<T>) => DecodeResult<T>> => {
  const stream = Bytes.makeStream(bytes)

  if (isIndefList(stream)) {
    return decodeIndefListLazy(stream)
  } else {
    return decodeDefListLazy(stream)
  }
}

const decodeIndefListLazyOption = (stream: Bytes.Stream) =>
  Result.gen(function* () {
    let i = 0
    let done = false

    yield* stream.shiftOne()

    if ((yield* stream.peekOne()) == 255) {
      yield* stream.shiftOne()
      done = true
    }

    const decodeItem = <T>(
      itemDecoder: IndexedDecoder<T>
    ): DecodeResult<T | undefined> =>
      Result.gen(function* () {
        if (done) {
          return undefined
        }

        const res = yield* itemDecoder(stream, i)

        i++

        if ((yield* stream.peekOne()) == 255) {
          yield* stream.shiftOne()
          done = true
        }

        return res
      })

    return decodeItem
  })

const decodeDefListLazyOption = (stream: Bytes.Stream) =>
  Result.gen(function* () {
    let i = 0
    let done = false

    const [m, n] = yield* decodeDefHead(stream)

    if (m != 4) {
      return yield* Result.fail(
        new DecodeError(stream, "Unexpected major type for list")
      )
    }

    if (i >= n) {
      done = true
    }

    const decodeItem = <T>(
      itemDecoder: IndexedDecoder<T>
    ): DecodeResult<T | undefined> =>
      Result.gen(function* () {
        if (done) {
          return undefined
        }

        const res = yield* itemDecoder(stream, i)

        i++

        if (i >= n) {
          done = true
        }

        return res
      })

    return decodeItem
  })

/**
 * @param bytes
 * @returns
 */
export const decodeListLazyOption = (
  bytes: Bytes.BytesLike
): DecodeResult<
  <T>(itemDecoder: IndexedDecoder<T>) => DecodeResult<T | undefined>
> => {
  const stream = Bytes.makeStream(bytes)

  if (isIndefList(stream)) {
    return decodeIndefListLazyOption(stream)
  } else {
    return decodeDefListLazyOption(stream)
  }
}

/**
 * This follows the serialization format that the Haskell input-output-hk/plutus UPLC evaluator (i.e. empty lists use `encodeDefList`, non-empty lists use `encodeIndefList`).
 * See [well-typed/cborg/serialise/src/Codec/Serialise/Class.hs](https://github.com/well-typed/cborg/blob/4bdc818a1f0b35f38bc118a87944630043b58384/serialise/src/Codec/Serialise/Class.hs#L181).
 * @param items already encoded
 * @returns
 */
export function encodeList(items: readonly number[][]): number[] {
  return items.length > 0 ? encodeIndefList(items) : encodeDefList(items)
}

/**
 * @returns
 */
function encodeIndefListStart(): number[] {
  return encodeIndefHead(4)
}

/**
 * @param list
 * @returns
 */
function encodeListInternal(list: readonly number[][]): number[] {
  /**
   * @type {number[]}
   */
  let res: number[] = []
  for (const item of list) {
    res = res.concat(item)
  }

  return res
}

const INDEF_LIST_END = [255]

/**
 * Encodes a list of CBOR encodeable items using CBOR indefinite length encoding.
 * @param list Each item is either already serialized.
 * @returns
 */
export function encodeIndefList(list: readonly number[][]): number[] {
  return encodeIndefListStart()
    .concat(encodeListInternal(list))
    .concat(INDEF_LIST_END)
}

/**
 * @param n
 * @returns
 */
function encodeDefListStart(n: bigint): number[] {
  return encodeDefHead(4, n)
}

/**
 * Encodes a list of CBOR encodeable items using CBOR definite length encoding
 * (i.e. header bytes of the element represent the length of the list).
 * @param items Each item is already serialized
 * @returns
 */
export function encodeDefList(items: readonly number[][]): number[] {
  return encodeDefListStart(BigInt(items.length)).concat(
    encodeListInternal(items)
  )
}

/**
 * @param bytes
 * @returns
 */
export const isList = (bytes: Bytes.BytesLike): boolean => {
  const m = peekMajorType(bytes)

  if (Result.isFailure(m)) {
    return false
  }

  return m.success == 4
}

/**
 * @param bytes
 * @returns
 */
export const isDefList = (bytes: Bytes.BytesLike): boolean => {
  const stream = Bytes.makeStream(bytes)

  const m = peekMajorType(stream)

  if (Result.isFailure(m)) {
    return false
  }

  const n = stream.peekOne()

  if (Result.isFailure(n)) {
    return false
  }

  return m.success == 4 && n.success != 4 * 32 + 31
}

/**
 * @param bytes
 * @returns
 */
export const isIndefList = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == 4 * 32 + 31
}

/**
 * Decodes a CBOR encoded map.
 * Calls a decoder function for each key-value pair (nothing is returned directly).
 *
 * The decoder function is responsible for separating the key from the value,
 * which are simply stored as consecutive CBOR elements.
 * @param keyDecoder
 * @param valueDecoder
 * @returns
 */
export const decodeMap =
  <TKey, TValue>(keyDecoder: Decoder<TKey>, valueDecoder: Decoder<TValue>) =>
  (bytes: Bytes.BytesLike): DecodeResult<[TKey, TValue][]> =>
    Result.gen(function* () {
      const stream = Bytes.makeStream(bytes)

      if (isIndefMap(stream)) {
        yield* stream.shiftOne()

        return yield* decodeIndefMap<TKey, TValue>(
          stream,
          keyDecoder,
          valueDecoder
        )
      } else {
        const [m, n] = yield* decodeDefHead(stream)

        if (m != 5) {
          return yield* Result.fail(new DecodeError(stream, "invalid def map"))
        }

        return yield* decodeDefMap<TKey, TValue>(
          stream,
          Number(n),
          keyDecoder,
          valueDecoder
        )
      }
    })

/**
 * Internal use only, header already decoded
 * @param stream
 * @param n
 * @param keyDecoder
 * @param valueDecoder
 * @returns
 */
const decodeDefMap = <TKey, TValue>(
  stream: Bytes.Stream,
  n: number,
  keyDecoder: Decoder<TKey>,
  valueDecoder: Decoder<TValue>
): DecodeResult<[TKey, TValue][]> =>
  Result.gen(function* () {
    const res: [TKey, TValue][] = []

    for (let i = 0; i < n; i++) {
      res.push([yield* keyDecoder(stream), yield* valueDecoder(stream)])
    }

    return res
  })

/**
 * Used internally, head already decoded
 * @template TKey
 * @template TValue
 * @param stream
 * @param keyDecoder
 * @param valueDecoder
 * @returns
 */
const decodeIndefMap = <TKey, TValue>(
  stream: Bytes.Stream,
  keyDecoder: Decoder<TKey>,
  valueDecoder: Decoder<TValue>
): DecodeResult<[TKey, TValue][]> =>
  Result.gen(function* () {
    const res: [TKey, TValue][] = []

    while ((yield* stream.peekOne()) != 255) {
      res.push([yield* keyDecoder(stream), yield* valueDecoder(stream)])
    }

    yield* stream.shiftOne()

    return res
  })

/**
 * Unlike lists, the default serialization format for maps seems to always be the defined format
 * @param pairs already encoded
 * @returns
 */
export function encodeMap(pairs: [number[], number[]][]): number[] {
  return encodeDefMap(pairs)
}

/**
 * Encodes a list of key-value pairs.
 * @param pairs
 * Each key and each value is an already encoded list of CBOR bytes.
 * @returns
 */
export function encodeDefMap(pairs: [number[], number[]][]): number[] {
  return encodeDefHead(5, BigInt(pairs.length)).concat(encodeMapInternal(pairs))
}

/**
 * Encodes a list of key-value pairs using the length undefined format.
 * @param pairs
 * Each key and each value is an already encoded list of CBOR bytes.
 * @returns
 */
export function encodeIndefMap(pairs: [number[], number[]][]): number[] {
  return encodeIndefHead(5).concat(encodeMapInternal(pairs)).concat([255])
}

/**
 * @param pairs already encoded
 * @returns
 */
function encodeMapInternal(pairs: [number[], number[]][]): number[] {
  let res: number[] = []

  for (const pair of pairs) {
    const key = pair[0]
    const value = pair[1]

    res = res.concat(key)
    res = res.concat(value)
  }

  return res
}

/**
 * @param bytes
 * @returns
 */
export const isMap = (bytes: Bytes.BytesLike): boolean => {
  const m = peekMajorType(bytes)

  if (Result.isFailure(m)) {
    return false
  }

  return m.success == 5
}

/**
 * @param bytes
 * @returns
 */
const isIndefMap = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == 5 * 32 + 31
}

const NULL_BYTE = 246 // m = 7, n = 22

/**
 * Checks if next element in `bytes` is a `null`.
 * Throws an error if it isn't.
 * @param bytes
 * @returns
 */
export const decodeNull = (bytes: Bytes.BytesLike): DecodeResult<null> => {
  const stream = Bytes.makeStream(bytes)

  return stream.shiftOne().pipe(
    Result.flatMap((b) => {
      if (b != NULL_BYTE) {
        return Result.fail(new DecodeError(stream, "not null"))
      }

      return Result.succeed(null)
    })
  )
}

/**
 * Encode `null` into its CBOR representation.
 * @param _null ignored
 * @returns
 */
export function encodeNull(_null: null = null): number[] {
  return [NULL_BYTE]
}

/**
 * @param bytes
 * @returns
 */
export const isNull = (bytes: Bytes.BytesLike): boolean => {
  const head = Bytes.makeStream(bytes).peekOne()

  if (Result.isFailure(head)) {
    return false
  }

  return head.success == NULL_BYTE
}

/**
 * @template T
 * @param decodeSome
 * @returns
 */
export const decodeNullOption =
  <T>(decodeSome: Decoder<T>) =>
  (bytes: Bytes.BytesLike): DecodeResult<T | undefined> => {
    const stream = Bytes.makeStream(bytes)

    if (isNull(stream)) {
      return decodeNull(stream).pipe(Result.map(() => undefined))
    } else {
      return decodeSome(stream)
    }
  }

/**
 * @param option
 * @returns
 */
export function encodeNullOption(option: number[] | undefined): number[] {
  return option ?? encodeNull()
}

/**
 * @template T
 * @param bytes
 * @param decodeSome
 * @returns
 */
export const decodeListOption =
  <T>(decodeSome: Decoder<T>) =>
  (bytes: Bytes.BytesLike): DecodeResult<T | undefined> =>
    decodeListLazyOption(bytes).pipe(
      Result.flatMap((decodeItem) => decodeItem(decodeSome))
    )

/**
 * @param option
 * @returns
 */
export function encodeListOption(option: number[] | undefined): number[] {
  return encodeList(option ? [option] : [])
}

/**
 * Decodes a CBOR encoded object with integer keys.
 * For each field a decoder is called which takes the field index and the field bytes as arguments.
 * @template Decoders
 * @param fieldDecoders
 * @returns
 */
export const decodeObjectIKey =
  <Decoders extends { [key: number]: Decoder<any> }>(fieldDecoders: Decoders) =>
  (
    bytes: Bytes.BytesLike
  ): DecodeResult<{
    [D in keyof Decoders]+?: Decoders[D] extends Decoder<infer T> ? T : never
  }> => {
    const stream = Bytes.makeStream(bytes)

    const res: Record<number, any> = {}

    return decodeMap(
      () => Result.succeed(null),
      (pairStream) =>
        Result.gen(function* () {
          const key = Number(yield* decodeInt(pairStream))

          const decoder: Decoder<any> | undefined = fieldDecoders[key]

          if (decoder === undefined) {
            return yield* Result.fail(
              new DecodeError(pairStream, `unhandled object field ${key}`)
            )
          }

          /* eslint-disable-next-line @typescript-eslint/no-unsafe-assignment */
          res[key] = yield* decoder(pairStream)
        })
    )(stream).pipe(
      Result.map(() => {
        return res as {
          [D in keyof Decoders]+?: Decoders[D] extends Decoder<infer T>
            ? T
            : never
        }
      })
    )
  }

/**
 * Decodes a CBOR encoded object with string keys.
 * For each field a decoder is called which takes the field index and the field bytes as arguments.
 * @template Decoders
 * @param fieldDecoders
 * @returns
 */
export const decodeObjectSKey =
  <Decoders extends { [key: string]: Decoder<any> }>(fieldDecoders: Decoders) =>
  (
    bytes: Bytes.BytesLike
  ): DecodeResult<{
    [D in keyof Decoders]+?: Decoders[D] extends Decoder<infer T> ? T : never
  }> => {
    const stream = Bytes.makeStream(bytes)

    const res: Record<string, any> = {}

    return decodeMap(
      () => Result.succeed(null),
      (pairStream) =>
        Result.gen(function* () {
          const key = yield* decodeString(pairStream)

          const decoder: Decoder<any> | undefined = fieldDecoders[key]

          if (decoder === undefined) {
            return yield* Result.fail(
              new DecodeError(pairStream, `unhandled object field ${key}`)
            )
          }

          /* eslint-disable-next-line @typescript-eslint/no-unsafe-assignment */
          res[key] = yield* decoder(pairStream)
        })
    )(stream).pipe(
      Result.map(() => {
        return res as {
          [D in keyof Decoders]+?: Decoders[D] extends Decoder<infer T>
            ? T
            : never
        }
      })
    )
  }

/**
 * Encodes an object with optional fields using integer keys.
 * @param object
 * A `Map` with integer keys representing the field indices.
 * @returns
 */
export function encodeObjectIKey(
  object: Map<number, number[]> | Record<number, number[]>
): number[] {
  const entries: [number[], number[]][] =
    object instanceof Map
      ? Array.from(object.entries()).map((pair) => [
          encodeInt(pair[0]),
          pair[1]
        ])
      : Object.entries(object).map((pair) => [
          encodeInt(parseInt(pair[0])),
          pair[1]
        ])

  return encodeDefMap(entries)
}

/**
 * Encodes an object with optional fields using string keys.
 * @param object
 * A `Map` with string keys representing the field indices.
 * @returns
 */
export function encodeObjectSKey(
  object: Map<string, number[]> | Record<string, number[]>
): number[] {
  const entries: [number[], number[]][] =
    object instanceof Map
      ? Array.from(object.entries()).map((pair) => [
          encodeString(pair[0]),
          pair[1]
        ])
      : Object.entries(object).map((pair) => [encodeString(pair[0]), pair[1]])

  return encodeDefMap(entries)
}

/**
 * @param bytes
 * @returns
 */
export const isObject = (bytes: Bytes.BytesLike): boolean => isMap(bytes)

const SET_TAG = 258n

/**
 * Like a list, but with an optional 258 tag
 * See: https://github.com/Emurgo/cardano-serialization-lib/releases/tag/13.0.0
 * @template T
 * @param itemDecoder
 * @returns
 */
export const decodeSet =
  <T>(itemDecoder: Decoder<T>) =>
  (bytes: Bytes.BytesLike): DecodeResult<T[]> => {
    const stream = Bytes.makeStream(bytes)

    if (isTag(stream)) {
      const tag = decodeTag(stream)

      if (Result.isFailure(tag)) {
        return Result.fail(tag.failure)
      }

      if (tag.success != SET_TAG) {
        return Result.fail(
          new DecodeError(
            stream,
            `expected tag ${SET_TAG} for set, got tag ${tag.success}`
          )
        )
      }
    }

    return decodeList(itemDecoder)(stream)
  }

/**
 * A tagged def list (tag 258n)
 * @param items
 * @returns
 */
export function encodeSet(items: number[][]): number[] {
  return encodeTag(SET_TAG).concat(encodeDefList(items))
}

/**
 * @param bytes
 * @returns
 */
export const isSet = (bytes: Bytes.BytesLike): boolean => {
  const t = peekTag(bytes)

  if (Result.isFailure(t)) {
    return false
  }

  return t.success == SET_TAG
}

const decodeSplitString = (stream: Bytes.Stream): DecodeResult<string> =>
  decodeList((itemBytes) => decodeStringInternal(itemBytes))(stream).pipe(
    Result.map((parts) => parts.join(""))
  )

/**
 * @param bytes
 * @returns
 */
export const decodeString = (bytes: Bytes.BytesLike): DecodeResult<string> => {
  const stream = Bytes.makeStream(bytes)

  if (isDefList(stream)) {
    return decodeSplitString(stream)
  } else {
    return decodeStringInternal(stream)
  }
}

/**
 * @param bytes
 * @returns
 */
const decodeStringInternal = (bytes: Bytes.BytesLike): DecodeResult<string> => {
  const stream = Bytes.makeStream(bytes)

  return decodeDefHead(stream).pipe(
    Result.flatMap(([m, n]): DecodeResult<number[]> => {
      if (m != 3) {
        return Result.fail(new DecodeError(stream, "unexpected"))
      }

      return stream.shiftMany(Number(n))
    }),
    Result.flatMap(Utf8.decode),
    Result.mapError((e) => {
      if (e._tag == "EncodingError") {
        return new DecodeError(stream, `invalid utf8 (${e.message})`)
      }

      return e
    })
  )
}

/**
 * Encodes a Utf8 string into Cbor bytes.
 * Strings can be split into lists with chunks of up to 64 bytes
 * to play nice with Cardano tx metadata constraints.
 * @param str
 * @param split
 * @returns
 */
export function encodeString(str: string, split: boolean = false): number[] {
  const bytes = Bytes.toArray(Utf8.encode(str))

  if (split && bytes.length > 64) {
    const chunks: number[][] = []

    let i = 0
    while (i < bytes.length) {
      // We encode the largest chunk up to 64 bytes
      // that is valid UTF-8
      let maxChunkLength = 64
      let chunk: number[]
      while (true) {
        chunk = bytes.slice(i, i + maxChunkLength)
        if (Utf8.isValid(chunk)) {
          break
        }
        maxChunkLength--
      }

      chunks.push(encodeDefHead(3, BigInt(chunk.length)).concat(chunk))
      i += chunk.length
    }

    return encodeDefList(chunks)
  } else {
    return encodeDefHead(3, BigInt(bytes.length)).concat(bytes)
  }
}

/**
 * @param bytes
 * @returns
 */
export const isString = (bytes: Bytes.BytesLike): boolean => {
  const m = peekMajorType(bytes)

  if (Result.isFailure(m)) {
    return false
  }

  return m.success == 3
}

/**
 * @param bytes
 * @returns
 */
export const decodeTag = (bytes: Bytes.BytesLike): DecodeResult<bigint> => {
  const stream = Bytes.makeStream(bytes)

  return decodeDefHead(stream).pipe(
    Result.flatMap(([m, n]): DecodeResult<bigint> => {
      if (m != 6) {
        return Result.fail(
          new DecodeError(stream, "unexpected major type for tag")
        )
      }

      return Result.succeed(n)
    })
  )
}

/**
 * Unrelated to constructor
 * @param tag
 * @returns
 */
export function encodeTag(tag: number | bigint): number[] {
  if (typeof tag == "number") {
    return encodeTag(BigInt(tag))
  } else if (tag < 0) {
    throw new Error("can't encode negative tag")
  }

  return encodeDefHead(6, tag)
}

/**
 * @param bytes
 * @returns
 */
export const isTag = (bytes: Bytes.BytesLike): boolean => {
  const m = peekMajorType(bytes)

  if (Result.isFailure(m)) {
    return false
  }

  return m.success == 6
}

/**
 * @param bytes
 * @returns
 */
export const peekTag = (
  bytes: Bytes.BytesLike
): PeekResult<bigint | undefined> => {
  const t = decodeTag(Bytes.makeStream(bytes).copy())

  if (Result.isFailure(t)) {
    if (t.failure._tag == "Cbor.DecodeError") {
      return Result.succeed(undefined)
    } else {
      return Result.fail(t.failure)
    }
  }

  return Result.succeed(t.success)
}

/**
 * @param bytes
 * @returns
 */
export const decodeTagged = (
  bytes: Bytes.BytesLike
): DecodeResult<[number, <T>(itemDecoder: Decoder<T>) => DecodeResult<T>]> =>
  Result.gen(function* () {
    const stream = Bytes.makeStream(bytes)

    if (isList(stream)) {
      const decodeItem = yield* decodeListLazy(stream)

      const tag = Number(yield* decodeItem(decodeInt))

      return [tag, decodeItem]
    } else {
      return yield* decodeConstrLazy(stream)
    }
  })

/**
 * @template Decoders
 * @template OptionalDecoders
 * @param itemDecoders
 * @param optionalDecoders
 * Defaults to empty tuple
 * @returns
 */
export const decodeTuple =
  <
    Decoders extends Array<Decoder<any>>,
    OptionalDecoders extends Array<Decoder<any>>
  >(
    itemDecoders: [...Decoders],
    optionalDecoders: [...OptionalDecoders] | [] = []
  ) =>
  (
    bytes: Bytes.BytesLike
  ): DecodeResult<
    [
      ...{
        [D in keyof Decoders]: Decoders[D] extends Decoder<infer T> ? T : never
      },
      ...{
        [D in keyof OptionalDecoders]: OptionalDecoders[D] extends Decoder<
          infer T
        >
          ? T | undefined
          : never
      }
    ]
  > =>
    Result.gen(function* () {
      const stream = Bytes.makeStream(bytes)

      /**
       * decodeList is the right decoder, but has the wrong type interface
       * Cast the result to `any` to avoid type errors
       */
      const res: any[] = yield* decodeList((itemStream, i) =>
        Result.gen(function* () {
          let decoder: Decoder<any> | undefined = itemDecoders[i]

          if (decoder === undefined) {
            decoder = optionalDecoders[i - itemDecoders.length]

            if (decoder === undefined) {
              return yield* Result.fail(
                new DecodeError(
                  itemStream,
                  `expected at most ${
                    itemDecoders.length + optionalDecoders.length
                  } items, got more than ${i}`
                )
              )
            }
          }

          // eslint-disable-next-line @typescript-eslint/no-unsafe-return
          return yield* decoder(itemStream)
        })
      )(stream)

      if (res.length < itemDecoders.length) {
        return yield* Result.fail(
          new DecodeError(
            stream,
            `expected at least ${itemDecoders.length} items, only got ${res.length}`
          )
        )
      }

      return res as [
        ...{
          [D in keyof Decoders]: Decoders[D] extends Decoder<infer T>
            ? T
            : never
        },
        ...{
          [D in keyof OptionalDecoders]: OptionalDecoders[D] extends Decoder<
            infer T
          >
            ? T | undefined
            : never
        }
      ]
    })

/**
 * @param bytes
 * @returns
 */
export function decodeTupleLazy(
  bytes: Bytes.BytesLike
): DecodeResult<<T>(itemDecoder: Decoder<T>) => DecodeResult<T>> {
  return decodeListLazy(bytes)
}

/**
 * @param tuple
 * @returns
 */
export function encodeTuple(tuple: number[][]): number[] {
  return encodeDefList(tuple)
}

/**
 * @param bytes
 * @returns
 */
export function isTuple(bytes: Bytes.BytesLike): boolean {
  return isList(bytes)
}
