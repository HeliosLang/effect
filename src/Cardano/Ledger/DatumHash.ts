import { Result, Schema, SchemaGetter } from "effect"
import { Hex } from "effect/encoding"
import * as Bytes from "../../Codecs/Bytes.js"
import {
  decodeBytes,
  type DecodeResult,
  encodeBytes
} from "../../Codecs/Cbor.js"
import * as Crypto from "../../Crypto/index.js"
import { schemaTransform } from "../../SchemaTransform.js"
import * as Data from "../Uplc/Data.js"

export function isValid(dh: string): boolean {
  return /^[0-9a-fA-F]+$/.test(dh) && dh.length == 64
}

export const DatumHash = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (dh: string) => isValid(dh) || "Invalid Cardano DatumHash"
    )
  ),
  Schema.brand("DatumHash")
)

export type DatumHash = typeof DatumHash.Type

export function make(bytes: Bytes.BytesLike) {
  return Schema.decodeResult(DatumHash)(Bytes.toHex(bytes))
}

export const FromUplcData = schemaTransform(Data.ByteArray, DatumHash, {
  decode: SchemaGetter.transform(Hex.encode),
  encode: SchemaGetter.transform(Bytes.toUint8Array)
})

export const decode = (bytes: Bytes.BytesLike): DecodeResult<DatumHash> =>
  decodeBytes(bytes).pipe(
    Result.map((bytes) => new Uint8Array(bytes)),
    Result.map(Hex.encode),
    Result.map(Schema.decodeSync(DatumHash))
  )

export function encode(dh: DatumHash): number[] {
  return encodeBytes(dh)
}

export function hash(d: Data.Data): DatumHash {
  return Hex.encode(Crypto.Blake2b.hashSync(Data.encode(d))) as DatumHash
}
