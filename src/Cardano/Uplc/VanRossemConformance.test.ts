import { describe, expect, it } from "bun:test"
import { Either } from "effect"
import { runSync } from "effect/Effect"
import * as Cost from "./Cost.js"
import * as Script from "./Script.js"
import * as Term from "./Term.js"

const FIXTURE_ROOT = `${import.meta.dir}/../../../test-vectors/van-rossem/semantics`
const FAILURE = "evaluation failure"

// The upstream budget goldens are generated with builtinCostModelE. Its
// equalsByteString calibration differs from the current ledger defaults, and
// the hash fixtures use equalsByteString to check their digest.
const CONFORMANCE_COST_PARAMS = Cost.PARAMS_V3_VAN_ROSSEM.slice()
CONFORMANCE_COST_PARAMS[64] = 30623
CONFORMANCE_COST_PARAMS[65] = 28755
CONFORMANCE_COST_PARAMS[66] = 75

async function readFixtureBytes(path: string): Promise<Uint8Array> {
  return new Uint8Array(await Bun.file(path).arrayBuffer())
}

function parseBudget(source: string): { cpu: bigint; mem: bigint } {
  const cpu = /cpu:\s*(\d+)/.exec(source)?.[1]
  const mem = /mem:\s*(\d+)/.exec(source)?.[1]

  if (cpu === undefined || mem === undefined) {
    throw new Error(`invalid budget fixture: ${source}`)
  }

  return { cpu: BigInt(cpu), mem: BigInt(mem) }
}

const fixturePaths = Array.from(
  new Bun.Glob("**/*.flat").scanSync({ cwd: FIXTURE_ROOT, onlyFiles: true })
).sort()

if (fixturePaths.length != 131) {
  throw new Error(`expected 131 Van Rossem fixtures, found ${fixturePaths.length}`)
}

describe("Van Rossem UPLC conformance", () => {
  for (const relativePath of fixturePaths) {
    it(relativePath, async () => {
      const inputPath = `${FIXTURE_ROOT}/${relativePath}`
      const expectedPath = `${inputPath}.expected`
      const budgetPath = inputPath.replace(/\.flat$/, ".budget.expected")
      const [root, expectedBytes, budgetSource] = await Promise.all([
        readFixtureBytes(inputPath),
        readFixtureBytes(expectedPath),
        Bun.file(budgetPath).text()
      ])
      const result = runSync(
        Script.eval(
          { version: 3, root },
          undefined,
          CONFORMANCE_COST_PARAMS
        )
      )
      const expectedText = new TextDecoder().decode(expectedBytes).trim()

      if (expectedText == FAILURE) {
        expect(Either.isLeft(result.value)).toBeTrue()
      } else {
        const expectedTerm = Either.getOrThrow(Term.decodeRoot(expectedBytes))

        if (expectedTerm._tag != "Const") {
          throw new Error("expected conformance result to be a constant")
        }

        expect(Either.getOrThrow(result.value)).toEqual(expectedTerm)
      }

      if (budgetSource.trim() != FAILURE) {
        expect(result.cost).toEqual(parseBudget(budgetSource))
      }
    })
  }
})
