import { expect, test } from "bun:test";
import { jsonText } from "./payloadText";
import { buildReflection } from "./protoReflection";
import { shortestFloat, shownMessage } from "./shownMessage";

const reflection = buildReflection([
  {
    path: "bin.ts",
    editorText: "",
    messages: [
      {
        name: "Sub",
        typeName: "bin.Sub",
        fields: [{ no: 1, name: "ratio", kind: "scalar", T: 2 }],
      },
      {
        name: "Dummy",
        typeName: "bin.Dummy",
        fields: [
          { no: 1, name: "f_enum", kind: "enum", T: "bin.Kind" },
          { no: 2, name: "f_enums", kind: "enum", repeat: 1, T: "bin.Kind" },
          { no: 3, name: "f_float", kind: "scalar", T: 2 },
          { no: 4, name: "f_double", kind: "scalar", T: 1 },
          { no: 5, name: "f_sub", kind: "message", T: "bin.Sub" },
          { no: 6, name: "by_name", kind: "map", K: 9, V: { kind: "enum", T: "bin.Kind" } },
          { no: 7, name: "f_string", kind: "scalar", T: 9 },
        ],
      },
      { name: "Plain", typeName: "bin.Plain", fields: [{ no: 1, name: "name", kind: "scalar", T: 9 }] },
    ],
    enums: [
      {
        name: "Kind",
        typeName: "bin.Kind",
        values: [
          ["UNSPECIFIED", 0],
          ["ONE", 1],
        ],
        prefix: "KIND_",
      },
    ],
    services: [],
    declarations: [],
  },
] as never);

const dummy = reflection.messages.get("bin.Dummy")!;

test("an enum is shown by the name the API declares, a float as the number that was sent", () => {
  const message = { fEnum: 1, fEnums: [0, 1, 7], fFloat: Math.fround(1.1), fDouble: 1.1, fSub: { ratio: Math.fround(0.1) }, byName: { a: 1 }, fString: "x" };
  expect(shownMessage(dummy, message)).toEqual({
    fEnum: "KIND_ONE",
    fEnums: ["KIND_UNSPECIFIED", "KIND_ONE", 7],
    fFloat: 1.1,
    fDouble: 1.1,
    fSub: { ratio: 0.1 },
    byName: { a: "KIND_ONE" },
    fString: "x",
  });
  expect(message.fEnum).toBe(1);
});

test("a message with nothing to say differently is the message itself", () => {
  const message = { name: "x" };
  expect(shownMessage(reflection.messages.get("bin.Plain"), message)).toBe(message);
  expect(shownMessage(undefined, message)).toBe(message);
});

test("a float that is no float32 is left alone", () => {
  expect(shortestFloat(Math.fround(16777216.5))).toBe(16777216);
  expect(shortestFloat(0.1)).toBe(0.1);
  expect(shortestFloat(NaN)).toBeNaN();
});

test("bytes print as base64 and the numbers JSON cannot write by name", () => {
  expect(jsonText({ bytes: new Uint8Array([1, 2, 255]), none: new Uint8Array(), floats: [NaN, Infinity, -Infinity, 0.5] })).toBe(
    '{"bytes":"AQL/","none":"","floats":["NaN","Infinity","-Infinity",0.5]}',
  );
});
