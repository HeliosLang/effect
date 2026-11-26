import { Effect, Result, Schema, SchemaGetter, SchemaIssue } from "effect"
import * as Bytes from "../../Codecs/Bytes.js"
import * as Cbor from "../../Codecs/Cbor.js"
import { schemaTransform } from "../../SchemaTransform.js"
import * as Data from "../Uplc/Data.js"
import * as Credential from "./Credential.js"
import * as DRep from "./DRep.js"
import * as PubKeyHash from "./PubKeyHash.js"
import * as ValidatorHash from "./ValidatorHash.js"

export type Registration = {
  _tag: "Registration"
  credential: Credential.Credential
}

export type Deregistration = {
  _tag: "Deregistration"
  credential: Credential.Credential
}

export type Delegation = {
  _tag: "Delegation"
  credential: Credential.Credential
  poolId: PubKeyHash.PubKeyHash
}

export type RegistrationAndVoteDelegation = {
  _tag: "RegistrationAndVoteDelegation"
  credential: Credential.Credential
  drep: DRep.DRep
  deposit: bigint
}

export type RegisterPool = {
  _tag: "RegisterPool"
  id: PubKeyHash.PubKeyHash
  vrf: PubKeyHash.PubKeyHash
  pledge: bigint
  margin: number
  //rewardAccount: any // TODO
  owners: readonly PubKeyHash.PubKeyHash[]
  //relays: any[] // TODO
  //metadata?: any // TODO
}

export type RetirePool = {
  _tag: "RetirePool"
  poolId: PubKeyHash.PubKeyHash
  epoch: number
}

export type DCert =
  | Registration
  | Deregistration
  | Delegation
  | RegistrationAndVoteDelegation
  | RegisterPool
  | RetirePool

export const FromUplcData = Data.Enum({
  Registration: {
    credential: Credential.FromUplcData
  },
  Deregistration: {
    credential: Credential.FromUplcData
  },
  Delegation: {
    credential: Credential.FromUplcData,
    poolId: PubKeyHash.FromUplcData
  },
  RegisterPool: {
    id: PubKeyHash.FromUplcData,
    vrf: PubKeyHash.FromUplcData,
    pledge: Data.BigInt,
    margin: Data.Int,
    owners: Data.Array(PubKeyHash.FromUplcData)
  },
  RetirePool: {
    poolId: PubKeyHash.FromUplcData,
    epoch: Data.Int
  }
}) as Schema.Codec<DCert, Data.Data>

const decodeV3 = (data: Data.Data): Effect.Effect<DCert, SchemaIssue.Issue> =>
  Effect.gen(function* () {
    if (!("fields" in data)) {
      return yield* Effect.fail(
        new SchemaIssue.InvalidValue(
          { message: "expected TxCert ConstrData" },
          data
        )
      )
    }

    const field = (index: number): Data.Data => {
      return data.fields[index] ?? data
    }

    switch (data.constructor) {
      case 0:
        return {
          _tag: "Registration" as const,
          credential: yield* Schema.decodeUnknownEffect(
            Credential.FromUplcData
          )(field(0))
        }
      case 1:
        return {
          _tag: "Deregistration" as const,
          credential: yield* Schema.decodeUnknownEffect(
            Credential.FromUplcData
          )(field(0))
        }
      case 2: {
        const credential = yield* Schema.decodeUnknownEffect(
          Credential.FromUplcData
        )(field(0))
        const delegatee = field(1)

        if (
          !("fields" in delegatee) ||
          delegatee.constructor !== 0 ||
          delegatee.fields[0] === undefined
        ) {
          return yield* Effect.fail(
            new SchemaIssue.InvalidValue(
              {
                message:
                  "only stake-pool delegation maps to the legacy DCert model"
              },
              delegatee
            )
          )
        }

        return {
          _tag: "Delegation" as const,
          credential,
          poolId: yield* Schema.decodeUnknownEffect(PubKeyHash.FromUplcData)(
            delegatee.fields[0]
          )
        }
      }
      case 3: {
        const delegatee = field(1)

        if (
          !("fields" in delegatee) ||
          delegatee.constructor !== 1 ||
          delegatee.fields[0] === undefined
        ) {
          return yield* Effect.fail(
            new SchemaIssue.InvalidValue(
              {
                message: "expected vote delegatee in registration certificate"
              },
              delegatee
            )
          )
        }

        return {
          _tag: "RegistrationAndVoteDelegation" as const,
          credential: yield* Schema.decodeUnknownEffect(
            Credential.FromUplcData
          )(field(0)),
          drep: yield* Schema.decodeUnknownEffect(DRep.FromUplcData)(
            delegatee.fields[0]
          ),
          deposit: yield* Schema.decodeUnknownEffect(Data.BigInt)(field(2))
        }
      }
      case 7:
        return {
          _tag: "RegisterPool" as const,
          id: yield* Schema.decodeUnknownEffect(PubKeyHash.FromUplcData)(
            field(0)
          ),
          vrf: yield* Schema.decodeUnknownEffect(PubKeyHash.FromUplcData)(
            field(1)
          ),
          pledge: 0n,
          margin: 0,
          owners: []
        }
      case 8:
        return {
          _tag: "RetirePool" as const,
          poolId: yield* Schema.decodeUnknownEffect(PubKeyHash.FromUplcData)(
            field(0)
          ),
          epoch: yield* Schema.decodeUnknownEffect(Data.Int)(field(1))
        }
      default:
        return yield* Effect.fail(
          new SchemaIssue.Forbidden(
            {
              message: `unsupported Plutus V3 TxCert constructor ${data.constructor}`
            },
            data
          )
        )
    }
  }).pipe(
    Effect.mapError((error) =>
      error instanceof Schema.SchemaError ? error.issue : error
    )
  )

const encodeV3 = (dcert: DCert): Data.Data => {
  const credential = (value: Credential.Credential) =>
    Schema.encodeSync(Credential.FromUplcData)(value)
  const pubKeyHash = (value: PubKeyHash.PubKeyHash) =>
    Schema.encodeSync(PubKeyHash.FromUplcData)(value)

  switch (dcert._tag) {
    case "Registration":
      return Data.makeConstrData(0, [
        credential(dcert.credential),
        Data.makeConstrData(1, [])
      ])
    case "Deregistration":
      return Data.makeConstrData(1, [
        credential(dcert.credential),
        Data.makeConstrData(1, [])
      ])
    case "Delegation":
      return Data.makeConstrData(2, [
        credential(dcert.credential),
        Data.makeConstrData(0, [pubKeyHash(dcert.poolId)])
      ])
    case "RegistrationAndVoteDelegation":
      return Data.makeConstrData(3, [
        credential(dcert.credential),
        Data.makeConstrData(1, [
          Schema.encodeSync(DRep.FromUplcData)(dcert.drep)
        ]),
        Data.makeIntData(dcert.deposit)
      ])
    case "RegisterPool":
      return Data.makeConstrData(7, [
        pubKeyHash(dcert.id),
        pubKeyHash(dcert.vrf)
      ])
    case "RetirePool":
      return Data.makeConstrData(8, [
        pubKeyHash(dcert.poolId),
        Data.makeIntData(dcert.epoch)
      ])
  }
}

export const FromUplcDataV3: Schema.Codec<DCert, Data.Data> = schemaTransform(
  Data.Data,
  Schema.Any,
  {
    decode: SchemaGetter.transformEffect((data) => decodeV3(data)),
    encode: SchemaGetter.transformEffect((dcert) =>
      Effect.succeed(encodeV3(dcert as DCert))
    )
  }
)

export const decode = (bytes: Bytes.BytesLike): Cbor.DecodeResult<DCert> =>
  Result.gen(function* () {
    const stream = Bytes.makeStream(bytes)

    const [tag, decodeItem] = yield* Cbor.decodeTagged(stream)

    switch (tag) {
      case 0:
        return {
          _tag: "Registration",
          credential: yield* decodeItem(Credential.decode)
        }
      case 1:
        return {
          _tag: "Deregistration",
          credential: yield* decodeItem(Credential.decode)
        }
      case 2:
        return {
          _tag: "Delegation",
          credential: yield* decodeItem(Credential.decode),
          poolId: yield* decodeItem(PubKeyHash.decode)
        }
      case 12:
        return {
          _tag: "RegistrationAndVoteDelegation",
          credential: yield* decodeItem(Credential.decode),
          drep: yield* decodeItem(DRep.decode),
          deposit: yield* decodeItem(Cbor.decodeInt)
        }
      default:
        return yield* Result.fail(
          new Cbor.DecodeError(stream, `unhandled tag '${tag}'`)
        )
    }
  })

export function encode(dcert: DCert): number[] {
  switch (dcert._tag) {
    case "Registration":
      return Cbor.encodeTuple([
        Cbor.encodeInt(0),
        Credential.encode(dcert.credential)
      ])
    case "Deregistration":
      return Cbor.encodeTuple([
        Cbor.encodeInt(1),
        Credential.encode(dcert.credential)
      ])
    case "Delegation":
      return Cbor.encodeTuple([
        Cbor.encodeInt(2),
        Credential.encode(dcert.credential),
        PubKeyHash.encode(dcert.poolId)
      ])
    case "RegistrationAndVoteDelegation":
      return Cbor.encodeTuple([
        Cbor.encodeInt(12),
        Credential.encode(dcert.credential),
        DRep.encode(dcert.drep),
        Cbor.encodeInt(dcert.deposit)
      ])
    case "RegisterPool":
      throw new Error("not yet implemented")
    case "RetirePool":
      return Cbor.encodeTuple([
        Cbor.encodeInt(4),
        PubKeyHash.encode(dcert.poolId),
        Cbor.encodeInt(dcert.epoch)
      ])
  }
}

export function equals(a: DCert, b: DCert): boolean {
  if (
    a._tag == "RegistrationAndVoteDelegation" &&
    b._tag == "RegistrationAndVoteDelegation"
  ) {
    return (
      Credential.equals(a.credential, b.credential) &&
      DRep.equals(a.drep, b.drep) &&
      a.deposit === b.deposit
    )
  } else if (a._tag == "Delegation" && b._tag == "Delegation") {
    return Credential.equals(a.credential, b.credential) && a.poolId == b.poolId
  } else if (a._tag == "Deregistration" && b._tag == "Deregistration") {
    return Credential.equals(a.credential, b.credential)
  } else if (a._tag == "RegisterPool" && b._tag == "RegisterPool") {
    // I don't think we have to check equality of the pool parameters because only one pool with a given id can be registered at a time, and this equality check is mainly used for that
    return a.id == b.id
  } else if (a._tag == "Registration" && b._tag == "Registration") {
    return Credential.equals(a.credential, b.credential)
  } else if (a._tag == "RetirePool" && b._tag == "RetirePool") {
    return a.poolId == b.poolId
  } else {
    return false
  }
}

export function validatorHash(dcert: DCert): ValidatorHash.ValidatorHash {
  switch (dcert._tag) {
    case "Registration":
    case "Deregistration":
    case "Delegation":
    case "RegistrationAndVoteDelegation": {
      if (dcert.credential._tag != "Validator") {
        throw new Error(`${dcert._tag} dcert not controlled by script`)
      }

      return dcert.credential.hash
    }
    default:
      throw new Error(`${dcert._tag} not controlled by script`)
  }
}
