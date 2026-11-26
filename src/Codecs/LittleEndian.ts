import { Result } from "effect"
import { EncodingError } from "effect/encoding"
import * as BigEndian from "./BigEndian.js"
import * as Bytes from "./Bytes.js"

/**
 * @import { IntLike } from "../index.js"
 */

/**
 * Little Endian bytes to bigint (doesnt need to be 32 bytes long)
 * @param bytes
 * @returns
 */
export function decode(
  bytes: Bytes.BytesLike
): Result.Result<bigint, EncodingError.EncodingError> {
  return BigEndian.decode(Bytes.toArray(bytes).reverse())
}

export function decodeOrThrow(bytes: Bytes.BytesLike): bigint {
  return Result.getOrThrow(decode(bytes))
}

/**
 * Little Endian 32 bytes
 * @param {IntLike} x
 * @returns {number[]}
 */
export function encode32(x: number | bigint): number[] {
  if (typeof x == "number") {
    return encode32(BigInt(x))
  } else {
    return Bytes.pad(BigEndian.encode(x).reverse(), 32)
  }
}
