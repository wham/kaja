package graphql

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/wham/kaja/v2/pkg/apps"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/dynamicpb"
)

func named(kind, name string) typeRef { return typeRef{Kind: kind, Name: name} }
func nonNull(of typeRef) typeRef      { return typeRef{Kind: kindNonNull, OfType: &of} }
func list(of typeRef) typeRef         { return typeRef{Kind: kindList, OfType: &of} }

func testSchema() *schema {
	text := "open"
	s := &schema{
		QueryType:    &rootRef{Name: "Query"},
		MutationType: &rootRef{Name: "Mutation"},
		Types: []typeDef{
			{Kind: kindScalar, Name: "String"}, {Kind: kindScalar, Name: "Int"}, {Kind: kindScalar, Name: "ID"},
			{Kind: kindScalar, Name: "Boolean"}, {Kind: kindScalar, Name: "DateTime"}, {Kind: kindScalar, Name: "JSON"},
			{Kind: kindEnum, Name: "State", EnumValues: []enumValue{{Name: "OPEN"}, {Name: "CLOSED"}}},
			{Kind: kindObject, Name: "Query", Fields: []fieldDef{
				{Name: "project", Type: named(kindObject, "Project"), Args: []inputValue{{Name: "id", Type: nonNull(named(kindScalar, "ID"))}}},
				{Name: "version", Type: nonNull(named(kindScalar, "String"))},
				{Name: "node", Type: named(kindInterface, "Node"), Args: []inputValue{{Name: "id", Type: nonNull(named(kindScalar, "ID"))}}},
				{Name: "root", Type: named(kindObject, "Query")},
			}},
			{Kind: kindObject, Name: "Mutation", Fields: []fieldDef{
				{Name: "taskCreate", Type: named(kindObject, "Task"), Args: []inputValue{{Name: "input", Type: nonNull(named(kindInputObject, "TaskInput"))}}},
			}},
			{Kind: kindInterface, Name: "Node", Fields: []fieldDef{{Name: "id", Type: nonNull(named(kindScalar, "ID"))}},
				PossibleTypes: []typeRef{{Name: "Project"}, {Name: "Task"}}},
			{Kind: kindObject, Name: "Project", Fields: []fieldDef{
				{Name: "id", Type: nonNull(named(kindScalar, "ID"))},
				{Name: "name", Type: named(kindScalar, "String")},
				{Name: "createdAt", Type: named(kindScalar, "DateTime")},
				{Name: "settings", Type: named(kindScalar, "JSON")},
				{Name: "old", Type: named(kindScalar, "String"), IsDeprecated: true},
				{Name: "tasks", Type: nonNull(named(kindObject, "TaskConnection")), Args: []inputValue{
					{Name: "first", Type: named(kindScalar, "Int")},
					{Name: "state", Type: named(kindEnum, "State"), DefaultValue: &text},
				}},
			}},
			{Kind: kindObject, Name: "TaskConnection", Fields: []fieldDef{
				{Name: "nodes", Type: nonNull(list(nonNull(named(kindObject, "Task"))))},
			}},
			{Kind: kindObject, Name: "Task", Fields: []fieldDef{
				{Name: "id", Type: nonNull(named(kindScalar, "ID"))},
				{Name: "title", Type: named(kindScalar, "String")},
				{Name: "estimate", Type: named(kindScalar, "Int")},
				{Name: "state", Type: named(kindEnum, "State")},
			}},
			{Kind: kindInputObject, Name: "TaskInput", InputFields: []inputValue{
				{Name: "title", Type: nonNull(named(kindScalar, "String"))},
				{Name: "estimate", Type: named(kindScalar, "Int")},
			}},
		},
	}
	s.index()
	return s
}

func TestGeneratedSurface(t *testing.T) {
	gen, err := generateProto(testSchema())
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`rpc Project(QueryProjectRequest) returns (QueryProjectResponse)`,
		`option (kaja.http_request) = "query project";`,
		`option (kaja.graphql_select) = "{\"id\":true,\"name\":true,\"createdAt\":true,\"settings\":true}";`,
		`optional string id = 1 [json_name = "id", (kaja.http_required) = true];`,
		`types.Project project = 1 [json_name = "project"];`,
		`rpc TaskCreate(MutationTaskCreateRequest) returns (MutationTaskCreateResponse)`,
	} {
		if !strings.Contains(gen.service, want) {
			t.Errorf("service proto is missing %q:\n%s", want, gen.service)
		}
	}
	for _, want := range []string{
		"message Query {",
		`google.protobuf.Value settings = 4 [json_name = "settings"];`,
		`optional string old = 5 [json_name = "old", deprecated = true];`,
		"// $args: { first: Int, state: State = open }",
		`repeated Task nodes = 1 [json_name = "nodes"];`,
		`optional string state = 4 [json_name = "state", (kaja.enum_values) = "OPEN", (kaja.enum_values) = "CLOSED"];`,
		`optional string typename = 2 [json_name = "__typename"];`,
		`optional double estimate = 2 [json_name = "estimate"];`,
	} {
		if !strings.Contains(gen.types, want) {
			t.Errorf("types proto is missing %q:\n%s", want, gen.types)
		}
	}
	if strings.Contains(gen.types, "message Mutation {") {
		t.Error("a root type nothing returns was written as a message")
	}
}

func TestDocument(t *testing.T) {
	s := testSchema()
	gen, _ := generateProto(s)
	selection, err := decodeSelection(`{"name":true,"tasks":{"$args":{"first":10,"state":"OPEN"},"nodes":{"title":true}}}`)
	if err != nil {
		t.Fatal(err)
	}
	query, variables, err := buildDocument(s, gen.bindings["graphql.Query/Project"], map[string]json.RawMessage{"id": json.RawMessage(`"p1"`)}, selection)
	if err != nil {
		t.Fatal(err)
	}
	want := `query Project($id: ID!, $first: Int, $state: State) {
  project(id: $id) {
    name
    tasks(first: $first, state: $state) {
      nodes {
        title
      }
    }
  }
}`
	if query != want {
		t.Errorf("got:\n%s\nwant:\n%s", query, want)
	}
	if string(variables["first"]) != "10" || string(variables["state"]) != `"OPEN"` || string(variables["id"]) != `"p1"` {
		t.Errorf("variables: %v", variables)
	}

	query, _, err = buildDocument(s, gen.bindings["graphql.Query/Node"], map[string]json.RawMessage{"id": json.RawMessage(`"n"`)}, map[string]any{"id": true, "title": true})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(query, "... on Task {\n      title\n    }") || !strings.Contains(query, "__typename") {
		t.Errorf("a field of one possible type was not written as a fragment:\n%s", query)
	}

	if _, _, err = buildDocument(s, gen.bindings["graphql.Query/Project"], nil, map[string]any{"nope": true}); err == nil || !strings.Contains(err.Error(), `Project has no field "nope"`) {
		t.Errorf("an unknown field was not refused: %v", err)
	}
	if _, _, err = buildDocument(s, gen.bindings["graphql.Query/Project"], nil, map[string]any{"tasks": map[string]any{"$args": map[string]any{"last": 1}}}); err == nil || !strings.Contains(err.Error(), "takes no argument") {
		t.Errorf("an unknown argument was not refused: %v", err)
	}
}

func open(t *testing.T, handler http.HandlerFunc) (apps.Instance, map[string]*boundMethod) {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	gen, err := generateProto(testSchema())
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := gen.write(dir); err != nil {
		t.Fatal(err)
	}
	methods, _, err := compileMethods(dir, gen)
	if err != nil {
		t.Fatal(err)
	}
	app := New()
	return &instance{app: app, client: &client{endpoint: server.URL, http: server.Client()}, schema: testSchema(), methods: methods, opened: map[string]string{"token": "t0"}}, methods
}

func invoke(t *testing.T, in apps.Instance, methods map[string]*boundMethod, path string, request string, selection string) (string, error) {
	t.Helper()
	message := dynamicpb.NewMessage(methods[path].input)
	if err := protojson.Unmarshal([]byte(request), message); err != nil {
		t.Fatal(err)
	}
	encoded, _ := proto.Marshal(message)
	stream, err := in.Invoke(context.Background(), &apps.Call{Method: path, Request: encoded, Headers: map[string]string{SelectHeader: url.QueryEscape(selection), "X-Trace": "1"}})
	if err != nil {
		return "", err
	}
	body, err := stream.Recv()
	if err != nil {
		t.Fatal(err)
	}
	response := dynamicpb.NewMessage(methods[path].output)
	if err := proto.Unmarshal(body, response); err != nil {
		t.Fatal(err)
	}
	text, _ := protojson.Marshal(response)
	var compact map[string]any
	_ = json.Unmarshal(text, &compact)
	normal, _ := json.Marshal(compact)
	return string(normal), nil
}

func TestInvoke(t *testing.T) {
	var sent struct {
		Query     string         `json:"query"`
		Variables map[string]any `json:"variables"`
	}
	var headers http.Header
	in, methods := open(t, func(w http.ResponseWriter, r *http.Request) {
		headers = r.Header
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &sent)
		_, _ = w.Write([]byte(`{"data":{"project":{"id":7,"name":"Kaja","createdAt":"2026-01-01T00:00:00Z","settings":{"a":[1]},"gone":1,
			"tasks":{"nodes":[{"title":"One","estimate":3},null]}}},
			"errors":[{"message":"partly","path":["project","tasks",0]}]}`))
	})
	got, err := invoke(t, in, methods, "graphql.Query/Project", `{"id":"p1"}`, `{"id":true,"name":true,"createdAt":true,"settings":true,"tasks":{"nodes":{"title":true,"estimate":true}}}`)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"errors":[{"message":"partly","path":["project","tasks","0"]}],"project":{"createdAt":"2026-01-01T00:00:00Z","id":"7","name":"Kaja","settings":{"a":[1]},"tasks":{"nodes":[{"estimate":3,"title":"One"}]}}}`
	if got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
	if sent.Variables["id"] != "p1" || !strings.Contains(sent.Query, "project(id: $id)") {
		t.Errorf("sent %+v", sent)
	}
	if headers.Get("Authorization") != "Bearer t0" || headers.Get("X-Trace") != "1" || headers.Get(SelectHeader) != "" {
		t.Errorf("headers %v", headers)
	}
}

func TestInvokeRefused(t *testing.T) {
	in, methods := open(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"data":{"project":null},"errors":[{"message":"No such project","extensions":{"code":"NOT_FOUND"}}]}`))
	})
	_, err := invoke(t, in, methods, "graphql.Query/Project", `{"id":"p1"}`, `true`)
	var upstream *apps.UpstreamError
	if !asUpstream(err, &upstream) || upstream.Code != "NOT_FOUND" || upstream.Message != "No such project" {
		t.Errorf("got %v", err)
	}
}

func asUpstream(err error, target **apps.UpstreamError) bool {
	upstream, ok := err.(*apps.UpstreamError)
	*target = upstream
	return ok
}
