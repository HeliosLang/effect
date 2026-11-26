import { Effect, Result, Schema, SchemaGetter } from "effect"
import { Hex } from "effect/encoding"
import * as Bytes from "../../Codecs/Bytes.js"
import {
  decodeBytes,
  DecodeError,
  type DecodeResult,
  encodeBytes
} from "../../Codecs/Cbor.js"
import * as Bip32 from "../../Crypto/Bip32.js"
import * as Blake2b from "../../Crypto/Blake2b.js"
import { schemaTransform } from "../../SchemaTransform.js"
import * as Data from "../Uplc/Data.js"
import type { PubKeyHash } from "./PubKeyHash.js"

export const isValid = Bip32.isValidVerificationKey

export const PubKey = Bip32.VerificationKey
export type PubKey = Bip32.VerificationKey

export const make = Bip32.makeVerificationKey

export const FromUplcData = schemaTransform(
  Data.ByteArray,
  Schema.toType(PubKey),
  {
    decode: SchemaGetter.transformEffect((bytes) =>
      Effect.fromResult(make(bytes))
    ),
    encode: SchemaGetter.transformEffect((vk: PubKey) =>
      Effect.succeed(Bip32.vkBytes(vk))
    )
  }
)

export const decode = (bytes: Bytes.BytesLike): DecodeResult<PubKey> =>
  decodeBytes(bytes).pipe(
    Result.flatMap(make),
    Result.mapError(
      (e) =>
        new DecodeError(
          Bytes.makeStream(bytes),
          ("message" in e ? e.message : e.annotations?.message) ??
            "Invalid Pub Key"
        )
    )
  )

export const bytes = Bip32.vkBytes

export function encode(pkh: PubKey): number[] {
  return encodeBytes(Bip32.vkBytes(pkh))
}

export const dummy: PubKey = Bip32.makeVerificationKeyUnsafe(
  new Uint8Array(new Array(32).fill(0))
) as PubKey

export function hash(pk: PubKey): PubKeyHash {
  return Hex.encode(Blake2b.hashSync(bytes(pk), 28)) as PubKeyHash
}
