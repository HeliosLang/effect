import { Result } from "effect"

export function zipWith<A, E, B, E2, C>(
  a: Result.Result<A, E>,
  b: Result.Result<B, E2>,
  f: (a: A, b: B) => C
): Result.Result<C, E | E2> {
  return Result.flatMap(a, (a) => Result.map(b, (b) => f(a, b)))
}
