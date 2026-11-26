import { Result, Schema, SchemaGetter } from "effect"
import { Hex } from "effect/encoding"
import * as Bytes from "../../Codecs/Bytes.js"
import {
  decodeBytes,
  type DecodeResult,
  encodeBytes
} from "../../Codecs/Cbor.js"
import { schemaTransform } from "../../SchemaTransform.js"
import * as Data from "../Uplc/Data.js"

export function isValid(vh: string): boolean {
  return /^[0-9a-fA-F]+$/.test(vh) && vh.length == 56
}

export const ValidatorHash = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (vh: string) => isValid(vh) || "Invalid Cardano ValidatorHash"
    )
  ),
  Schema.brand("ValidatorHash")
)

export type ValidatorHash = typeof ValidatorHash.Type

export function make(bytes: Bytes.BytesLike) {
  return Schema.decodeResult(ValidatorHash)(Bytes.toHex(bytes))
}

export const FromUplcData = schemaTransform(Data.ByteArray, ValidatorHash, {
  decode: SchemaGetter.transform(Hex.encode),
  encode: SchemaGetter.transform(Bytes.toUint8Array)
})

export const decode = (bytes: Bytes.BytesLike): DecodeResult<ValidatorHash> =>
  decodeBytes(bytes).pipe(
    Result.map((bytes) => new Uint8Array(bytes)),
    Result.map(Hex.encode),
    Result.map(Schema.decodeSync(ValidatorHash))
  )

export function encode(vh: ValidatorHash): number[] {
  return encodeBytes(vh)
}
