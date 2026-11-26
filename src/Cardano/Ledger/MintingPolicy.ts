import { Result, Schema, SchemaGetter } from "effect"
import { Hex } from "effect/encoding"
import * as Bytes from "../../Codecs/Bytes.js"
import * as Cbor from "../../Codecs/Cbor.js"
import { schemaTransform } from "../../SchemaTransform.js"
import * as Data from "../Uplc/Data.js"
import * as ValidatorHash from "./ValidatorHash.js"

export type MintingPolicy = "" | ValidatorHash.ValidatorHash

export function isValid(mph: string): mph is MintingPolicy {
  const n = mph.length

  if (n == 0) {
    return true
  } else {
    return /^[0-9a-fA-F]+$/.test(mph) && n == 56
  }
}

export const MintingPolicy = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (mph: string) => isValid(mph) || "Invalid Cardano MintingPolicy"
    )
  )
) as Schema.Codec<MintingPolicy, string>

export const FromUplcData = schemaTransform(Data.ByteArray, MintingPolicy, {
  decode: SchemaGetter.transform(Hex.encode),
  encode: SchemaGetter.transform(Bytes.toUint8Array)
})

export function make(policy: Bytes.BytesLike) {
  return Schema.decodeResult(MintingPolicy)(Bytes.toHex(policy))
}

export const decode = (
  bytes: Bytes.BytesLike
): Cbor.DecodeResult<MintingPolicy> =>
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

export function encode(policy: MintingPolicy): number[] {
  return Cbor.encodeBytes(policy)
}

export function hash(policy: MintingPolicy): ValidatorHash.ValidatorHash {
  if (policy == "") {
    throw new Error("can't convert Ada policy to hash")
  }

  return policy
}

export const compare = (a: MintingPolicy, b: MintingPolicy) =>
  Bytes.compare(a, b)
