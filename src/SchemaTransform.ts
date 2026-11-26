import { Schema, SchemaGetter } from "effect"

export function schemaTransform<
  From extends Schema.Constraint,
  To extends Schema.Constraint,
  RD = never,
  RE = never
>(
  from: From,
  to: To,
  options: {
    decode: SchemaGetter.Getter<To["Encoded"], From["Type"], RD>
    encode: SchemaGetter.Getter<From["Type"], To["Encoded"], RE>
  }
) {
  return Schema.decodeTo<To, From, RD, RE>(to, options)(from)
}
