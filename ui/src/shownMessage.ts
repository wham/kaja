import { FieldInfo, IMessageType, ScalarType } from "@protobuf-ts/runtime";

/**
 * A message as it is shown, which is what a script reads with two things said the way
 * the API says them: an enum by its name, and a float as the number that was sent
 * rather than the double it widened into. The keys stay the ones a script reads.
 */
export function shownMessage(type: IMessageType<any> | undefined, value: unknown): unknown {
  if (!type || !rewrites(type) || value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const message = value as Record<string, unknown>;
  const shown: Record<string, unknown> = { ...message };
  for (const field of type.fields) {
    if (field.oneof) {
      const group = message[field.oneof] as Record<string, unknown> | undefined;
      if (group?.oneofKind === field.localName) shown[field.oneof] = { ...group, [field.localName]: shownField(field, group[field.localName]) };
    } else if (message[field.localName] !== undefined) {
      shown[field.localName] = shownField(field, message[field.localName]);
    }
  }
  return shown;
}

type Shape =
  | { kind: "scalar"; T: ScalarType }
  | { kind: "enum"; T: () => [string, { [key: number]: unknown }, string?] }
  | { kind: "message"; T: () => IMessageType<any> };

function shownField(field: FieldInfo, value: unknown): unknown {
  if (field.kind === "map") {
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shownValue(field.V as Shape, item)]));
  }
  if (field.repeat && Array.isArray(value)) return value.map((item) => shownValue(field as Shape, item));
  return shownValue(field as Shape, value);
}

function shownValue(shape: Shape, value: unknown): unknown {
  if (shape.kind === "message") return shownMessage(shape.T(), value);
  if (shape.kind === "enum") {
    const [, members, prefix] = shape.T();
    const name = typeof value === "number" ? members[value] : undefined;
    // The prefix the generated enum drops is part of the name the API declares.
    return typeof name === "string" ? (prefix ?? "") + name : value;
  }
  return shape.T === ScalarType.FLOAT && typeof value === "number" ? shortestFloat(value) : value;
}

// The shortest decimal that is the same float, which is the one that was written.
export function shortestFloat(value: number): number {
  if (!Number.isFinite(value) || Math.fround(value) !== value) return value;
  for (let digits = 1; digits <= 9; digits++) {
    const short = Number(value.toPrecision(digits));
    if (Math.fround(short) === value) return short;
  }
  return value;
}

// Whether a type holds anything shown differently, so that most responses are not copied.
const rewritten = new WeakMap<IMessageType<any>, boolean>();

function rewrites(type: IMessageType<any>, visiting: Set<IMessageType<any>> = new Set()): boolean {
  const known = rewritten.get(type);
  if (known !== undefined) return known;
  if (visiting.has(type)) return false;
  visiting.add(type);
  const found = type.fields.some((field) => {
    const shape = (field.kind === "map" ? field.V : field) as Shape;
    if (shape.kind === "enum") return true;
    if (shape.kind === "scalar") return shape.T === ScalarType.FLOAT;
    return rewrites(shape.T(), visiting);
  });
  visiting.delete(type);
  // A type met again on its own path says nothing yet, so only a whole answer is kept.
  if (found || visiting.size === 0) rewritten.set(type, found);
  return found;
}
