import { describe, expect, it } from "bun:test";
import { IMessageType, ScalarType } from "@protobuf-ts/runtime";
import { App } from "./apps";
import { addField, callsListingFields, fieldRows, removeField } from "./requestFields";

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
const rows = (code: string, path: string[] = []) =>
  fieldRows(code, apps, call, path).map((row) => `${row.property === undefined ? " " : "x"} ${row.name}${row.walks ? " >" : ""}`);
const added = (code: string, path: string[]) => {
  const result = addField(code, apps, call, path)!;
  return [result.code, result.code.slice(result.at, result.at + 2)];
};

describe("fieldRows", () => {
  it("lists every field, ticked where it is written, and the messages as the way in", () => {
    const code = `${head}Issues.List({ owner: "wham", filter: { milestone: "v1" } });\n`;
    expect(rows(code)).toEqual(["x owner", "  perPage", "  state", "  labels", "  sort", "x filter >"]);
    expect(rows(code, ["filter"])).toEqual(["x milestone", "  name >"]);
    expect(rows(code, ["filter", "name"])).toEqual(["  eq"]);
  });

  it("ticks a message whose value is computed rather than walking into it", () => {
    expect(rows(`${head}Issues.List({ filter: saved });\n`).at(-1)).toBe("x filter");
  });

  it("lists a property no field names, so it can still be taken out", () => {
    expect(rows(`${head}Issues.List({ owner: "wham", ownr: "x" });\n`).at(-1)).toBe("x ownr");
    const unresolved = `${head}Issues.Gone({ owner: "wham" });\n`;
    expect(callsListingFields(unresolved, apps)).toEqual(new Map([[call, false]]));
    expect(fieldRows(unresolved, apps, call, []).map((row) => row.name)).toEqual(["owner"]);
  });

  it("lists nothing for a request that is computed", () => {
    const code = `${head}Issues.List(request);\n`;
    expect(callsListingFields(code, apps).size).toBe(0);
    expect(callsListingFields(`${head}Issues.List();\n`, apps)).toEqual(new Map([[call, true]]));
    expect(rows(code)).toEqual([]);
  });
});

describe("callsListingFields", () => {
  it("says whether a field is still to be written, inside a written message too", () => {
    const written = (filter: string) => `${head}Issues.List({ owner: "", perPage: 0, state: 0, labels: [], sort: "", filter: ${filter} });\n`;
    const lacking = (filter: string) => callsListingFields(written(filter), apps).get(call);
    expect(lacking(`{ milestone: "", name: { eq: "" } }`)).toBe(false);
    expect(lacking(`{ milestone: "" }`)).toBe(true);
    expect(lacking("saved")).toBe(false);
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
    expect(removeField(computed, computed.indexOf("owner"))).toBe(`${head}Issues.List({ perPage: pages * 2, filter: { milestone: "v1" } });\n`);
    expect(removeField(computed, computed.indexOf("filter"))).toBe(`${head}Issues.List({ owner, perPage: pages * 2 });\n`);
  });

  it("takes a message it emptied with it, but leaves the request", () => {
    expect(removeField(code, code.indexOf("milestone"))).toBe(`${head}Issues.List({ owner: "wham", perPage: 30 });\n`);
    const deep = `${head}Issues.List({ filter: { name: { eq: "a" } } });\n`;
    expect(removeField(deep, deep.indexOf("eq"))).toBe(`${head}Issues.List({});\n`);
  });
});
