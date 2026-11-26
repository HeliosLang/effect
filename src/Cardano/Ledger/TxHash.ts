import { Result, Schema, SchemaGetter } from "effect"
import { Hex } from "effect/encoding"
import * as Bytes from "../../Codecs/Bytes.js"
import * as Cbor from "../../Codecs/Cbor.js"
import { schemaTransform } from "../../SchemaTransform.js"
import { Data } from "../Uplc/index.js"

export function isValid(hash: string): hash is TxHash {
  return hash.length == 64 && /^[0-9a-fA-F]+$/.test(hash)
}

export const TxHash = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((id: string) => isValid(id) || "Invalid Cardano TxHash")
  ),
  Schema.brand("TxHash")
)

export type TxHash = typeof TxHash.Type

export const FromUplcData = schemaTransform(
  Data.EnumVariant(0, {
    bytes: Data.ByteArray
  }),
  TxHash,
  {
    decode: SchemaGetter.transform(({ bytes }) => Hex.encode(bytes)),
    encode: SchemaGetter.transform((hex) => ({
      bytes: Bytes.toUint8Array(hex)
    }))
  }
)

export const FromUplcDataV3 = schemaTransform(Data.Hex, TxHash, {
  decode: SchemaGetter.transform((hex) => hex),
  encode: SchemaGetter.transform((hex) => hex)
})

export function make(txId: Bytes.BytesLike) {
  return Schema.decodeResult(TxHash)(Bytes.toHex(txId))
}

export const decode = (bytes: Bytes.BytesLike): Cbor.DecodeResult<TxHash> =>
  Cbor.decodeBytes(bytes).pipe(
    Result.flatMap(make),
    Result.mapError((e) => {
      if (e._tag == "SchemaError") {
        return new Cbor.DecodeError(Bytes.makeStream(bytes), e.message)
      } else {
        return e
      }
    })
  )

export function encode(txId: TxHash): number[] {
  return Cbor.encodeBytes(txId)
}

export function compare(a: TxHash, b: TxHash): number {
  return Bytes.compare(a, b)
}
