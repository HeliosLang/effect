import { Context } from "effect"

export class IsMainnet extends Context.Service<IsMainnet, boolean>()(
  "Cardano.Network.IsMainnet"
) {}
