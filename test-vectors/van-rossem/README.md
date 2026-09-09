# Van Rossem UPLC conformance vectors

These fixtures are copied from `IntersectMBO/plutus` commit
`af9bed74e0a3f3632aa1a824f4710c3b2d4ce3d1`, under
`plutus-conformance/test-cases/uplc/evaluation/builtin/semantics`.

The suite covers the Array and Value builtins plus builtins 71–74 (`keccak_256`,
`blake2b_224`, `integerToByteString`, and `byteStringToInteger`). The upstream
repository is licensed under Apache-2.0. The original `.uplc` sources are
retained beside the generated `.flat`, `.flat.expected`, and `.budget.expected`
files so failures can be inspected without another checkout.
