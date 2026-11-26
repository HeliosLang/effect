import { Context, Effect } from "effect"
import type { Tx } from "../Ledger/Tx.js"
import type { TxHash } from "../Ledger/TxHash.js"
import { ConnectionError, TxNotFound, UnexpectedFormat } from "./errors.js"

class Tx$ extends Context.Service<
  Tx$,
  (
    hash: TxHash
  ) => Effect.Effect<Tx, ConnectionError | UnexpectedFormat | TxNotFound>
>()("Cardano.Network.Tx") {}

export { Tx$ as Tx }
