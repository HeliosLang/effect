import { Effect, Result, Schema, SchemaGetter } from "effect"
import { Hex } from "effect/encoding"
import * as Bytes from "../../Codecs/Bytes.js"
import {
  decodeBytes,
  type DecodeResult,
  encodeBytes
} from "../../Codecs/Cbor.js"
import { schemaTransform } from "../../SchemaTransform.js"
import * as Data from "../Uplc/Data.js"

export function isValid(pkh: string): pkh is PubKeyHash {
  return /^[0-9a-fA-F]+$/.test(pkh) && pkh.length == 56
}

export const PubKeyHash = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (pkh: string) => isValid(pkh) || "Invalid Cardano PubKeyHash"
    )
  ),
  Schema.brand("PubKeyHash")
)

export type PubKeyHash = typeof PubKeyHash.Type

export function make(bytes: Bytes.BytesLike) {
  return Schema.decodeResult(PubKeyHash)(Bytes.toHex(bytes))
}

export const FromUplcData = schemaTransform(Data.ByteArray, PubKeyHash, {
  decode: SchemaGetter.transform(Hex.encode),
  encode: SchemaGetter.transform((s) =>
    Effect.runSync(Effect.fromResult(Hex.decode(s)))
  )
})

export const decode = (bytes: Bytes.BytesLike): DecodeResult<PubKeyHash> =>
  decodeBytes(bytes).pipe(
    Result.map((bytes) => new Uint8Array(bytes)),
    Result.map(Hex.encode),
    Result.map(Schema.decodeSync(PubKeyHash))
  )

export function encode(pkh: PubKeyHash): number[] {
  return encodeBytes(pkh)
}
