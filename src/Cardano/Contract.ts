import { Context, Effect, Result, Schema } from "effect"
import { Bytes, Utf8 } from "../Codecs/index.js"
import {
  Address,
  AssetClass,
  Assets,
  Credential,
  DRep,
  PubKeyHash,
  RewardAddress,
  Tx,
  UTxO,
  UTxORef,
  ValidatorHash
} from "./Ledger/index.js"
import * as Network from "./Network/index.js"
import * as TxBuilder from "./TxBuilder.js"
import { Data, Script, Value } from "./Uplc/index.js"

/**
 * A 'Contract' is a special validator which can be upgraded through named
 * staking-validator endpoints.
 */
const cborHex =
  "0101002232323232323232323232325333573466e1c00d20001330093375e6ae84d55cf1baa33300b00b37586ae8401400403524010e73656564206e6f74207370656e7400153335734a666ae68cdc424000006266e2000d200614a02646466ae6ccc02ccdc424000666f7c0094ccd5cd19b870054800852210541646d696e0014890956616c696461746f720037c66ae84d5d11aab9e37546ae84d5d1000a492f7265666572656e636520696e70757420646f65736e277420636f6e7461696e20617574686f7269747920746f6b656e0033573666016a666ae68cdc3802a40082646464a666ae68cdc3801240002a666ae68cdc3999bdf00548810541646d696e00001480004cdc3999bdf00548810956616c696461746f7200001480005280a999ab9a3370e00490010992999ab9a3370e666f7c0192210541646d696e0037c66ae84d5d11aab9e37546ae84d5d1000a4000266e1cccdef80324410956616c696461746f720037c66ae84d5d11aab9e37546ae84d5d1000a40002940d55cf1baa33300d00d37586ae84028d5d09aab9e00314a26f8cd5d09aba2357446ae88d5d10049aab9d00137546ae84d5d11aba200814a29212756616c696461746f722063616e2774206d616e61676520617574686f7269747920746f6b656e73003300b3371e6eb8d5d0992999ab9a3370e6aae740052002135573c0022c6ea8d55ce9998048049bab357426ae88d5d11aba2357446ae88d5d10039bad357426ae88010dd71aba1325333573466e1cd55ce800a400026aae7800458dd51aba1357446ae88d5d11aab9e37546ae84d5d1000a491c756e6578706563746564207374616b696e672076616c696461746f720035573c6ea8ccc030030dd61aba13574400c0046eb8c8c8c8c94ccd5cd19b8700348000400454ccd5cd19b87003480084d5d09aab9e37546ae84d55cf1baa357426aae78dd51aba1357446aae78dd51998060061bac357420120022a666ae68cdc3801a400826ae84d55cf1baa00115333573466e1c00d20061357426aae78dd51aba135573c6ea8d5d09aba200215333573466e1c00d20081357426aae78dd51aba135573c6ea80044c039240113756e737570706f7274656420707572706f736500357420026aae78008d55ce8009baa357426ae88d5d10030980524914756e737570706f727465642072656465656d657200375a6ae84004d55cf0011aab9d00137546ae84d5d10011aab9e37546ae84004d55cf1baa0062225333573466e1c005200013574200426660060066ae88008cdc0800a400444464a666ae68cdd79aba135573c6ea800400840044ccc010010d5d10018011aba10022253335734004293098018009299ab9c001162225333573466e1c005200013574200426660060066ae88008cdc0800a4005"

/**
 * Compiled from a UPLCv3 validator parameterized by ADMIN which succeeds only
 * when ADMIN occurs in ScriptContext.tx.signers. Its redeemer is ignored.
 */
const adminValidatorCborHex =
  "010100223253335734660020026eb0d5d09aba2357446ae88d5d11aba2357446ae88d5d11aab9e37546ae84d55cf1baa002149854cd5ce2481176d697373696e672061646d696e207369676e6174757265001622533357346ae8c0045280a999ab9a3371e6eb8d5d08008020a5113300200235744003"

const validatorTokenName = Bytes.toHex(Utf8.encode("Validator"))
const adminTokenName = Bytes.toHex(Utf8.encode("Admin"))
const adminEndpointName = "Admin"

export function make(seed: UTxORef.UTxORef) {
  const unapplied: Script.Script<3> = {
    version: 3,
    root: Bytes.toUint8Array(cborHex)
  }

  return Script.apply(unapplied, [
    { data: Schema.encodeSync(UTxORef.FromUplcDataV3)(seed) }
  ]).pipe(Effect.map((script) => ({ ...script, version: 3 as const })))
}

export function makeAdminValidator(admin: PubKeyHash.PubKeyHash) {
  const unapplied: Script.Script<3> = {
    version: 3,
    root: Bytes.toUint8Array(adminValidatorCborHex)
  }

  return Script.apply(unapplied, [Bytes.toUint8Array(admin)]).pipe(
    Effect.map((script) => ({ ...script, version: 3 as const }))
  )
}

export class Contract extends Context.Service<Contract, Script.Script<3>>()(
  "Cardano.Contract"
) {}

export const seed = (contract: Script.Script<3>) =>
  Effect.gen(function* () {
    const [seedValue] = yield* Script.extractParams(contract)

    if (!Value.isData(seedValue)) {
      return yield* Effect.fail(new Error("expected seed data parameter"))
    }

    return yield* Schema.decodeEffect(UTxORef.FromUplcDataV3)(seedValue.data)
  })

export const hash = Effect.map(Contract, Script.hash)

export const validatorAsset = Effect.map(hash, (contractHash) =>
  AssetClass.make(contractHash, validatorTokenName)
)

export const adminAsset = Effect.map(hash, (contractHash) =>
  AssetClass.make(contractHash, adminTokenName)
)

/** Returns contract-address UTxOs containing an asset from this contract. */
const $utxos = () =>
  Effect.gen(function* () {
    const contractHash = yield* hash
    const address = yield* Address.script(contractHash)
    const getUTxOsAt = yield* Network.UTxOsAt
    const utxos = yield* getUTxOsAt(address)

    return utxos.filter((utxo) =>
      Object.keys(utxo.output.assets).some((key) =>
        key.startsWith(contractHash)
      )
    )
  })

export { $utxos as utxos }

const endpointName = (utxo: UTxO.UTxO): string | undefined => {
  const datum = utxo.output.datum

  if (datum === undefined || !("bytes" in datum)) {
    return undefined
  }

  const decoded = Utf8.decode(datum.bytes)

  return Result.isSuccess(decoded) ? decoded.success : undefined
}

const endpointUTxOs = () =>
  Effect.gen(function* () {
    const admin = yield* adminAsset
    const validator = yield* validatorAsset

    return (yield* $utxos()).filter((utxo) => {
      const isAdmin = utxo.output.assets[admin] === 1n
      const isValidator = utxo.output.assets[validator] === 1n

      return (
        isAdmin !== isValidator &&
        utxo.output.refScript !== undefined &&
        endpointName(utxo) !== undefined
      )
    })
  })

const findEndpoint = (name: string) =>
  Effect.gen(function* () {
    if (name.length === 0) {
      return yield* Effect.fail(new Error("endpoint name must not be empty"))
    }

    const matches = (yield* endpointUTxOs()).filter(
      (utxo) => endpointName(utxo) === name
    )

    if (matches.length === 0) {
      return yield* Effect.fail(new Error(`Couldn't find endpoint '${name}'`))
    }

    if (matches.length > 1) {
      return yield* Effect.fail(new Error(`Endpoint '${name}' is ambiguous`))
    }

    return matches[0]
  })

const authorityTag = (
  utxo: UTxO.UTxO,
  admin: string,
  validator: string,
  adminOnly: boolean
): 1 | 2 | undefined => {
  if (utxo.output.assets[admin] === 1n) {
    return 1
  }

  if (!adminOnly && utxo.output.assets[validator] === 1n) {
    return 2
  }

  return undefined
}

const hasCalledEndpoint = (
  b: TxBuilder.TxBuilder,
  admin: string,
  validator: string,
  adminOnly: boolean
) =>
  b.refInputs.some((utxo) => {
    const script = utxo.output.refScript

    if (
      authorityTag(utxo, admin, validator, adminOnly) === undefined ||
      script === undefined
    ) {
      return false
    }

    const scriptHash = Script.hash(script)

    return b.rewardingRedeemers.some(
      ({ addr }) => RewardAddress.credential(addr).hash === scriptHash
    )
  })

const requireCalledEndpoint = (
  b: TxBuilder.TxBuilder,
  admin: string,
  validator: string,
  adminOnly: boolean
) =>
  hasCalledEndpoint(b, admin, validator, adminOnly)
    ? Effect.succeed(b)
    : Effect.fail(
        new Error(
          adminOnly
            ? "No Admin endpoint has been called; call Contract.callEndpoint() first"
            : "No endpoint has been called; call Contract.callEndpoint() first"
        )
      )

const buildAuthorizationRedeemer =
  (admin: string, validator: string, adminOnly: boolean) => (tx: Tx.Tx) => {
    for (
      let refInputPtr = 0;
      refInputPtr < tx.body.refInputs.length;
      refInputPtr++
    ) {
      const refInput = tx.body.refInputs[refInputPtr]
      const script = refInput.output.refScript
      const endpointAuthorityTag = authorityTag(
        refInput,
        admin,
        validator,
        adminOnly
      )

      if (endpointAuthorityTag === undefined || script === undefined) {
        continue
      }

      const scriptHash = Script.hash(script)
      const withdrawalPtr = tx.body.withdrawals.findIndex(
        ([address]) => RewardAddress.credential(address).hash === scriptHash
      )

      if (withdrawalPtr >= 0) {
        return Data.makeConstrData(endpointAuthorityTag, [
          Data.makeIntData(refInputPtr),
          Data.makeIntData(withdrawalPtr)
        ])
      }
    }

    throw new Error("No called endpoint found in transaction")
  }

export const callEndpoint =
  (name: string, ...args: Data.Data[]) =>
  (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const endpoint = yield* findEndpoint(name)
      const script = endpoint.output.refScript

      if (script === undefined) {
        return yield* Effect.fail(
          new Error(`Endpoint '${name}' has no reference script`)
        )
      }

      const scriptHash = Script.hash(script)
      const rewardAddress = yield* RewardAddress.script(scriptHash)

      if (
        b.refInputs.some((utxo) => utxo.ref === endpoint.ref) ||
        b.withdrawals.some(({ address }) => address === rewardAddress)
      ) {
        return yield* Effect.fail(
          new Error(`Endpoint '${name}' has already been called`)
        )
      }

      b = yield* TxBuilder.refer({ dedupe: "fail" })(endpoint)(b)
      b = yield* TxBuilder.withdraw(
        rewardAddress,
        0n,
        Data.makeListData(args)
      )(b)

      return b
    })

export const callEndpointEffect = (name: string, ...args: Data.Data[]) =>
  Effect.flatMap(callEndpoint(name, ...args))

const registerEndpointValidator =
  (validator: Script.Script<3>, validatorHash: ValidatorHash.ValidatorHash) =>
  (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const params = yield* Network.Params.params

      b = TxBuilder.attachScript(validator)(b)

      return yield* TxBuilder.registerAndDelegateVote(
        Credential.makeValidator(validatorHash),
        DRep.alwaysAbstain,
        BigInt(params.stakeAddrDeposit),
        Data.makeListData([])
      )(b)
    })

export const init =
  (admin: PubKeyHash.PubKeyHash) => (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const contract = yield* Contract
      const getUTxO = yield* Network.UTxO
      const seedResolved = yield* getUTxO(yield* seed(contract))
      const contractHash = yield* hash
      const asset = yield* adminAsset
      const address = yield* Address.script(contractHash)
      const adminValidator = yield* makeAdminValidator(admin)
      const adminValidatorHash = Script.hash(adminValidator)

      b = yield* TxBuilder.spend({ dedupe: "keep" })(seedResolved)(b)
      b = TxBuilder.attachScript(contract)(b)
      b = TxBuilder.sign(admin)(b)
      b = yield* registerEndpointValidator(
        adminValidator,
        adminValidatorHash
      )(b)
      b = yield* TxBuilder.mint({ redeemerDedupe: "update" })(
        { [asset]: 1n },
        (builtTx) => {
          const seedInputPtr = builtTx.body.inputs
            .map((input) => input.ref)
            .indexOf(seedResolved.ref)

          if (seedInputPtr < 0) {
            throw new Error("seed input not found in tx inputs")
          }

          return Data.makeConstrData(0, [Data.makeIntData(seedInputPtr)])
        }
      )(b)
      b = yield* TxBuilder.pay({
        address,
        assets: { [asset]: 1n },
        datum: Data.makeByteArrayData(Utf8.encode(adminEndpointName)),
        refScript: adminValidator
      })(b)

      return b
    })

export const initEffect = (admin: PubKeyHash.PubKeyHash) =>
  Effect.flatMap(init(admin))

const mintAuthorized =
  (assets: Assets.Assets, adminOnly = false) =>
  (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const contract = yield* Contract
      const admin = yield* adminAsset
      const validator = yield* validatorAsset

      b = yield* requireCalledEndpoint(b, admin, validator, adminOnly)
      b = TxBuilder.attachScript(contract)(b)

      return yield* TxBuilder.mint()(
        assets,
        buildAuthorizationRedeemer(admin, validator, adminOnly)
      )(b)
    })

const spendAuthorized =
  (inputs: UTxO.UTxO | UTxO.UTxO[], adminOnly = false) =>
  (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const contract = yield* Contract
      const admin = yield* adminAsset
      const validator = yield* validatorAsset

      b = yield* requireCalledEndpoint(b, admin, validator, adminOnly)
      b = TxBuilder.attachScript(contract)(b)

      return yield* TxBuilder.spend()(
        inputs,
        buildAuthorizationRedeemer(admin, validator, adminOnly)
      )(b)
    })

const assertValidatorIsNew = (
  name: string,
  validator: Script.Script<3>,
  endpoints: readonly UTxO.UTxO[],
  replaced?: UTxO.UTxO
) => {
  const validatorHash = Script.hash(validator)

  if (
    endpoints.some(
      (utxo) => utxo.ref !== replaced?.ref && endpointName(utxo) === name
    )
  ) {
    return Effect.fail(new Error(`Endpoint '${name}' already exists`))
  }

  if (
    endpoints.some(
      (utxo) =>
        utxo.ref !== replaced?.ref &&
        utxo.output.refScript !== undefined &&
        Script.hash(utxo.output.refScript) === validatorHash
    )
  ) {
    return Effect.fail(new Error(`Validator '${validatorHash}' already exists`))
  }

  return Effect.succeed(validatorHash)
}

const addEndpoint =
  (name: string, validator: Script.Script<3>, tokenName: string) =>
  (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      if (name.length === 0) {
        return yield* Effect.fail(new Error("endpoint name must not be empty"))
      }

      const endpoints = yield* endpointUTxOs()
      const validatorHash = yield* assertValidatorIsNew(
        name,
        validator,
        endpoints
      )
      const contractHash = yield* hash
      const asset = AssetClass.make(contractHash, tokenName)
      const address = yield* Address.script(contractHash)

      b = yield* mintAuthorized({ [asset]: 1n }, true)(b)
      b = yield* registerEndpointValidator(validator, validatorHash)(b)
      b = yield* TxBuilder.pay({
        address,
        assets: { [asset]: 1n },
        datum: Data.makeByteArrayData(Utf8.encode(name)),
        refScript: validator
      })(b)

      return b
    })

export const addValidator = (name: string, validator: Script.Script<3>) =>
  addEndpoint(name, validator, validatorTokenName)

export const addAdmin = (name: string, validator: Script.Script<3>) =>
  addEndpoint(name, validator, adminTokenName)

export const addValidatorEffect = (name: string, validator: Script.Script<3>) =>
  Effect.flatMap(addValidator(name, validator))

export const addAdminEffect = (name: string, validator: Script.Script<3>) =>
  Effect.flatMap(addAdmin(name, validator))

export const removeValidator =
  (name: string, ...args: Data.Data[]) =>
  (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const endpoint = yield* findEndpoint(name)
      const validator = endpoint.output.refScript

      if (validator === undefined) {
        return yield* Effect.fail(
          new Error(`Endpoint '${name}' has no reference script`)
        )
      }

      if (b.refInputs.some((utxo) => utxo.ref === endpoint.ref)) {
        return yield* Effect.fail(
          new Error(`Endpoint '${name}' cannot authorize its own removal`)
        )
      }

      const admin = yield* adminAsset
      const validatorAssetClass = yield* validatorAsset
      const asset =
        endpoint.output.assets[admin] === 1n ? admin : validatorAssetClass
      const validatorHash = Script.hash(validator)

      b = TxBuilder.attachScript(validator)(b)
      b = yield* spendAuthorized(endpoint, true)(b)
      b = yield* mintAuthorized({ [asset]: -1n }, true)(b)
      b = yield* TxBuilder.deregister(
        Credential.makeValidator(validatorHash),
        Data.makeListData(args)
      )(b)

      return b
    })

export const removeValidatorEffect = (name: string, ...args: Data.Data[]) =>
  Effect.flatMap(removeValidator(name, ...args))

export const updateValidator =
  (
    name: string,
    validator: Script.Script<3>,
    ...oldValidatorArgs: Data.Data[]
  ) =>
  (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const endpoint = yield* findEndpoint(name)
      const oldValidator = endpoint.output.refScript

      if (oldValidator === undefined) {
        return yield* Effect.fail(
          new Error(`Endpoint '${name}' has no reference script`)
        )
      }

      if (b.refInputs.some((utxo) => utxo.ref === endpoint.ref)) {
        return yield* Effect.fail(
          new Error(`Endpoint '${name}' cannot authorize its own update`)
        )
      }

      const oldValidatorHash = Script.hash(oldValidator)
      const newValidatorHash = Script.hash(validator)

      if (oldValidatorHash === newValidatorHash) {
        return yield* Effect.fail(
          new Error(`Validator '${name}' did not change`)
        )
      }

      yield* assertValidatorIsNew(
        name,
        validator,
        yield* endpointUTxOs(),
        endpoint
      )

      const contractHash = yield* hash
      const admin = yield* adminAsset
      const validatorAssetClass = yield* validatorAsset
      const asset =
        endpoint.output.assets[admin] === 1n ? admin : validatorAssetClass
      const address = yield* Address.script(contractHash)

      b = TxBuilder.attachScript(oldValidator)(b)
      b = yield* spendAuthorized(endpoint, true)(b)
      b = yield* TxBuilder.deregister(
        Credential.makeValidator(oldValidatorHash),
        Data.makeListData(oldValidatorArgs)
      )(b)
      b = yield* registerEndpointValidator(validator, newValidatorHash)(b)
      b = yield* TxBuilder.pay({
        address,
        assets: { [asset]: 1n },
        datum: Data.makeByteArrayData(Utf8.encode(name)),
        refScript: validator
      })(b)

      return b
    })

export const updateValidatorEffect = (
  name: string,
  validator: Script.Script<3>,
  ...oldValidatorArgs: Data.Data[]
) => Effect.flatMap(updateValidator(name, validator, ...oldValidatorArgs))

export const mint = (assets: Assets.Assets) => (b: TxBuilder.TxBuilder) =>
  Effect.gen(function* () {
    const contractHash = yield* hash
    const admin = yield* adminAsset
    const validator = yield* validatorAsset

    for (const key in assets) {
      if (!key.startsWith(contractHash)) {
        return yield* Effect.fail(
          new Error("minted asset not related to contract")
        )
      }

      if (key === admin || key === validator) {
        return yield* Effect.fail(
          new Error(
            "Admin and Validator tokens must be managed with endpoint helpers"
          )
        )
      }
    }

    return yield* mintAuthorized(assets)(b)
  })

export const mintEffect = (assets: Assets.Assets) =>
  Effect.flatMap(mint(assets))

export const spend =
  (inputs: UTxO.UTxO | UTxO.UTxO[]) => (b: TxBuilder.TxBuilder) =>
    Effect.gen(function* () {
      const contractHash = yield* hash
      const address = yield* Address.script(contractHash)
      const admin = yield* adminAsset
      const validator = yield* validatorAsset

      for (const utxo of Array.isArray(inputs) ? inputs : [inputs]) {
        if (utxo.output.address !== address) {
          return yield* Effect.fail(new Error("spending unrelated UTxO"))
        }

        if (
          (utxo.output.assets[admin] ?? 0n) > 0n ||
          (utxo.output.assets[validator] ?? 0n) > 0n
        ) {
          return yield* Effect.fail(
            new Error(
              "Admin and Validator UTxOs must be managed with endpoint helpers"
            )
          )
        }
      }

      return yield* spendAuthorized(inputs)(b)
    })

export const spendEffect = (utxos: UTxO.UTxO | UTxO.UTxO[]) =>
  Effect.flatMap(spend(utxos))
