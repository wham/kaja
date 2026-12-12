import { describe, expect, it } from "bun:test";
import { IMessageType, ScalarType } from "@protobuf-ts/runtime";
import { App } from "./apps";
import { addableFields, addField, callsTakingFields, removeField, writtenFields } from "./requestFields";

function messageType(typeName: string, fields: any[]): IMessageType<any> {
  return {
    typeName,
    fields: fields.map((field, index) => ({ no: index + 1, localName: field.name, jsonName: field.name, ...field })),
  } as unknown as IMessageType<any>;
}

enum State {
  UNSPECIFIED = 0,
  OPEN = 1,
}

const comparator = messageType("issues.v1.Comparator", [{ name: "eq", kind: "scalar", T: ScalarType.STRING }]);
const filter = messageType("issues.v1.Filter", [
  { name: "milestone", kind: "scalar", T: ScalarType.STRING },
  { name: "name", kind: "message", T: () => comparator },
]);
const listRequest = messageType("issues.v1.ListRequest", [
  { name: "owner", kind: "scalar", T: ScalarType.STRING },
  { name: "perPage", kind: "scalar", T: ScalarType.INT32 },
  { name: "state", kind: "enum", T: () => ["issues.v1.State", State, "STATE_"] },
  { name: "labels", kind: "scalar", T: ScalarType.STRING, repeat: 1 },
  { name: "sort", kind: "scalar", T: ScalarType.STRING, options: { "kaja.enum_values": ["created", "updated"] } },
  { name: "filter", kind: "message", T: () => filter },
]);

const apps = [
  {
    configuration: { name: "issues" },
    services: [{ name: "Issues", packageName: "issues.v1", sourcePath: "issues", typeName: "issues.v1.Issues", methods: [] }],
    reflection: {
      messages: new Map(),
      enums: new Map(),
      services: new Map([["issues.v1.Issues", { typeName: "issues.v1.Issues", methods: [{ name: "List", I: listRequest, O: listRequest }] }]]),
    },
    sources: [{ path: "issues.ts", importPath: "issues", serviceNames: ["Issues"], interfaces: {}, enums: { State: { object: State } } }],
  } as unknown as App,
];

const head = `import { Issues } from "issues";\n\n`;
const call = head.length;
const names = (code: string, path: string[] = []) => addableFields(code, apps, call, path).map((field) => field.localName);
const added = (code: string, path: string[]) => {
  const result = addField(code, apps, call, path)!;
  return [result.code, result.code.slice(result.at, result.at + 2)];
};

describe("addableFields", () => {
  it("lists what the request doesn't write, and the messages it writes as the way in", () => {
    const code = `${head}Issues.List({ owner: "wham", filter: { milestone: "v1" } });\n`;
    expect(names(code)).toEqual(["perPage", "state", "labels", "sort", "filter"]);
    expect(names(code, ["filter"])).toEqual(["name"]);
    expect(names(code, ["filter", "name"])).toEqual(["eq"]);
  });

  it("has nothing to add to a request that is computed", () => {
    const code = `${head}Issues.List(request);\n`;
    expect(callsTakingFields(code, apps).size).toBe(0);
    expect(callsTakingFields(`${head}Issues.List();\n`, apps)).toEqual(new Set([call]));
    expect(names(code)).toEqual([]);
  });
});

describe("addField", () => {
  it("writes a field after the last one, on the line the request is on", () => {
    expect(added(`${head}Issues.List({ owner: "wham" });\n`, ["perPage"])).toEqual([`${head}Issues.List({ owner: "wham", perPage: 0 });\n`, "0 "]);
  });

  it("takes a line of its own where the fields have one each, before a trailing comma", () => {
    expect(added(`${head}Issues.List({\n  owner: "wham",\n});\n`, ["labels"])[0]).toBe(`${head}Issues.List({\n  owner: "wham",\n  labels: [],\n});\n`);
  });

  it("writes the request where the call has none, or an empty one", () => {
    expect(added(`${head}Issues.List();\n`, ["owner"])).toEqual([`${head}Issues.List({ owner: "" });\n`, '""']);
    expect(added(`${head}Issues.List({});\n`, ["owner"])[0]).toBe(`${head}Issues.List({ owner: "" });\n`);
  });

  it("writes the objects on the way to a field, into the ones already there", () => {
    expect(added(`${head}Issues.List({ owner: "wham" });\n`, ["filter", "name", "eq"])).toEqual([
      `${head}Issues.List({ owner: "wham", filter: { name: { eq: "" } } });\n`,
      '""',
    ]);
    expect(added(`${head}Issues.List({ filter: { milestone: "v1" } });\n`, ["filter", "name", "eq"])[0]).toBe(
      `${head}Issues.List({ filter: { milestone: "v1", name: { eq: "" } } });\n`,
    );
  });

  it("imports the enum a field is written with, and still says where the value is", () => {
    expect(added(`${head}Issues.List({ owner: "wham" });\n`, ["state"])).toEqual([
      `import { Issues, State } from "issues";\n\nIssues.List({ owner: "wham", state: State.OPEN });\n`,
      "St",
    ]);
  });

  it("starts a field at the first value the API names for it", () => {
    expect(added(`${head}Issues.List({});\n`, ["sort"])[0]).toBe(`${head}Issues.List({ sort: "created" });\n`);
  });

  it("refuses a field the request already writes", () => {
    expect(addField(`${head}Issues.List({ owner: "wham" });\n`, apps, call, ["owner"])).toBeUndefined();
  });
});

describe("removeField", () => {
  const code = `${head}Issues.List({ owner: "wham", perPage: 30, filter: { milestone: "v1" } });\n`;

  it("takes the property and the comma that went with it", () => {
    expect(removeField(code, code.indexOf("owner"))).toBe(`${head}Issues.List({ perPage: 30, filter: { milestone: "v1" } });\n`);
    expect(removeField(`${head}Issues.List({ owner: "wham", perPage: 30 });\n`, code.indexOf("perPage"))).toBe(`${head}Issues.List({ owner: "wham" });\n`);
  });

  it("takes a field whose value is computed, and a whole object", () => {
    const computed = `${head}Issues.List({ owner, perPage: pages * 2, filter: { milestone: "v1" } });\n`;
    expect(writtenFields(computed, call).map((field) => field.name)).toEqual(["owner", "perPage", "filter"]);
    const [owner, , whole] = writtenFields(computed, call);
    expect(removeField(computed, owner.property)).toBe(`${head}Issues.List({ perPage: pages * 2, filter: { milestone: "v1" } });\n`);
    expect(removeField(computed, whole.property)).toBe(`${head}Issues.List({ owner, perPage: pages * 2 });\n`);
  });

  it("leaves an object it emptied", () => {
    expect(removeField(code, code.indexOf("milestone"))).toBe(`${head}Issues.List({ owner: "wham", perPage: 30, filter: {} });\n`);
  });
});
