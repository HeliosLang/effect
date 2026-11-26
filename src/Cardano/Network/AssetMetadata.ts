import { Context, Effect, Schema } from "effect"
import type { AssetClass } from "../Ledger/AssetClass.js"

export const AssetMetadata = Schema.Struct({
  name: Schema.String,
  decimals: Schema.Int,
  ticker: Schema.String,
  description: Schema.String,
  logo: Schema.optional(Schema.String)
})

export type AssetMetadata = typeof AssetMetadata.Type

export class Fetch extends Context.Service<
  Fetch,
  (ac: AssetClass) => Effect.Effect<AssetMetadata, Error>
>()("Cardano.Network.AssetMetadata.Fetch") {}
