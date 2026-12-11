import { expect, test } from "bun:test";
import { MessageType } from "@protobuf-ts/runtime";
import { defaultSelection, GRAPHQL_SELECT_OPTION, graphqlFailure, resultType, selectionText, wireSelection } from "./graphqlSelect";

const Task: MessageType<any> = new MessageType("graphql.types.Task", [{ no: 1, name: "due_date", kind: "scalar", jsonName: "due_date", T: 9 }]);
const Project: MessageType<any> = new MessageType("graphql.types.Project", [
  { no: 1, name: "name", kind: "scalar", jsonName: "name", T: 9 },
  { no: 2, name: "tasks", kind: "message", jsonName: "tasks", repeat: 2, T: () => Task },
  { no: 3, name: "typename", kind: "scalar", jsonName: "__typename", T: 9 },
]);
const Response: MessageType<any> = new MessageType("graphql.QueryProjectResponse", [
  { no: 1, name: "project", kind: "message", jsonName: "project", T: () => Project },
  { no: 2, name: "errors", kind: "message", jsonName: "errors", repeat: 2, T: () => Task },
]);

test("a selection travels under the names the server declares", () => {
  const selection = { name: true, typename: true, tasks: { $args: { first: 2, dueDate: "x" }, dueDate: true }, nope: true };
  expect(wireSelection(resultType(Response), selection)).toEqual({
    name: true,
    __typename: true,
    tasks: { $args: { first: 2, dueDate: "x" }, due_date: true },
    nope: true,
  });
  expect(wireSelection(resultType(Response), true)).toBe(true);
});

test("the mark is the selection a generated call starts from", () => {
  expect(defaultSelection({ [GRAPHQL_SELECT_OPTION]: '{"name":true,"tasks":{"dueDate":true}}' })).toEqual({ name: true, tasks: { dueDate: true } });
  expect(defaultSelection({})).toBeUndefined();
  expect(selectionText({ name: true, tasks: { dueDate: true } })).toBe("{\n  name: true,\n  tasks: {\n    dueDate: true,\n  },\n}");
});

test("errors beside the data fail the call and keep the response", () => {
  const response = { project: { name: "a" }, errors: [{ message: "partly" }] };
  expect(graphqlFailure(response)).toEqual({ message: "partly", code: "GRAPHQL_ERROR", body: response });
  expect(graphqlFailure({ project: {}, errors: [] })).toBeUndefined();
});
