import { Result, Schema, SchemaGetter } from "effect"
import * as Bytes from "../../Codecs/Bytes.js"
import * as Cbor from "../../Codecs/Cbor.js"
import { schemaTransform } from "../../SchemaTransform.js"
import * as Data from "../Uplc/Data.js"
import * as Credential from "./Credential.js"
import * as PubKeyHash from "./PubKeyHash.js"
import * as ValidatorHash from "./ValidatorHash.js"

export const DRep = Schema.Union([
  Schema.TaggedStruct("Credential", {
    credential: Credential.Credential
  }),
  Schema.TaggedStruct("AlwaysAbstain", {}),
  Schema.TaggedStruct("AlwaysNoConfidence", {})
])

export type DRep = typeof DRep.Type

export const alwaysAbstain: DRep = { _tag: "AlwaysAbstain" }

export const alwaysNoConfidence: DRep = { _tag: "AlwaysNoConfidence" }

export const FromUplcData = schemaTransform(
  Data.Enum({
    Credential: { credential: Credential.FromUplcData },
    AlwaysAbstain: {},
    AlwaysNoConfidence: {}
  }),
  Schema.toType(DRep),
  {
    decode: SchemaGetter.transform((drep) => drep),
    encode: SchemaGetter.transform((drep) => drep)
  }
) as Schema.Codec<DRep, Data.Data>

export const decode = (bytes: Bytes.BytesLike): Cbor.DecodeResult<DRep> =>
  Result.gen(function* () {
    const stream = Bytes.makeStream(bytes)
    const [tag, decodeItem] = yield* Cbor.decodeTagged(stream)

    switch (tag) {
      case 0:
        return {
          _tag: "Credential",
          credential: Credential.makePubKey(
            yield* decodeItem(PubKeyHash.decode)
          )
        }
      case 1:
        return {
          _tag: "Credential",
          credential: Credential.makeValidator(
            yield* decodeItem(ValidatorHash.decode)
          )
        }
      case 2:
        return alwaysAbstain
      case 3:
        return alwaysNoConfidence
      default:
        return yield* Result.fail(
          new Cbor.DecodeError(stream, `unexpected DRep tag '${tag}'`)
        )
    }
  })

export function encode(drep: DRep): number[] {
  switch (drep._tag) {
    case "Credential":
      return Cbor.encodeTuple([
        Cbor.encodeInt(drep.credential._tag === "PubKey" ? 0 : 1),
        Cbor.encodeBytes(Credential.bytes(drep.credential))
      ])
    case "AlwaysAbstain":
      return Cbor.encodeTuple([Cbor.encodeInt(2)])
    case "AlwaysNoConfidence":
      return Cbor.encodeTuple([Cbor.encodeInt(3)])
  }
}

export function equals(a: DRep, b: DRep): boolean {
  return (
    a._tag === b._tag &&
    (a._tag !== "Credential" ||
      (b._tag === "Credential" &&
        Credential.equals(a.credential, b.credential)))
  )
}
