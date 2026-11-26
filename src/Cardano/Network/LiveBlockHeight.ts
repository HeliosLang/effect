import { Context, Effect } from "effect"
import { ConnectionError } from "./errors.js"

export class FetchLiveBlockHeight extends Context.Service<
  FetchLiveBlockHeight,
  () => Effect.Effect<number, ConnectionError, never>
>()("Cardano.Network.FetchLiveBlockHeight") {}
