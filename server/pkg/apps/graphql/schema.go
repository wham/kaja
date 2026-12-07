package graphql

import (
	"encoding/json"
	"fmt"
	"strings"
)

// introspectionQuery asks a server for its whole schema. Arguments are asked for
// without `includeDeprecated`, which servers older than the 2021 specification
// refuse outright.
const introspectionQuery = `query IntrospectionQuery {
  __schema {
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types {
      kind name description
      fields(includeDeprecated: true) {
        name description isDeprecated deprecationReason
        args { name description defaultValue type { ...TypeRef } }
        type { ...TypeRef }
      }
      inputFields { name description defaultValue type { ...TypeRef } }
      enumValues(includeDeprecated: true) { name isDeprecated }
      possibleTypes { name }
    }
  }
}
fragment TypeRef on __Type {
  kind name
  ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } } }
}`

const (
	kindScalar      = "SCALAR"
	kindObject      = "OBJECT"
	kindInterface   = "INTERFACE"
	kindUnion       = "UNION"
	kindEnum        = "ENUM"
	kindInputObject = "INPUT_OBJECT"
	kindList        = "LIST"
	kindNonNull     = "NON_NULL"
)

type typeRef struct {
	Kind   string   `json:"kind"`
	Name   string   `json:"name"`
	OfType *typeRef `json:"ofType"`
}

// text is the reference as GraphQL writes it, which is what a variable is declared as.
func (t *typeRef) text() string {
	if t == nil {
		return ""
	}
	switch t.Kind {
	case kindNonNull:
		return t.OfType.text() + "!"
	case kindList:
		return "[" + t.OfType.text() + "]"
	}
	return t.Name
}

// named is the type under every list and non-null wrapper.
func (t *typeRef) named() string {
	for t != nil && t.OfType != nil {
		t = t.OfType
	}
	if t == nil {
		return ""
	}
	return t.Name
}

func (t *typeRef) required() bool { return t != nil && t.Kind == kindNonNull }

// listDepth counts the lists a value is wrapped in.
func (t *typeRef) listDepth() int {
	depth := 0
	for ; t != nil; t = t.OfType {
		if t.Kind == kindList {
			depth++
		}
	}
	return depth
}

type inputValue struct {
	Name         string  `json:"name"`
	Description  string  `json:"description"`
	DefaultValue *string `json:"defaultValue"`
	Type         typeRef `json:"type"`
}

// mandatory is an argument a call cannot leave out.
func (v *inputValue) mandatory() bool { return v.Type.required() && v.DefaultValue == nil }

type fieldDef struct {
	Name              string       `json:"name"`
	Description       string       `json:"description"`
	IsDeprecated      bool         `json:"isDeprecated"`
	DeprecationReason string       `json:"deprecationReason"`
	Args              []inputValue `json:"args"`
	Type              typeRef      `json:"type"`
}

func (f *fieldDef) argument(name string) *inputValue {
	for i := range f.Args {
		if f.Args[i].Name == name {
			return &f.Args[i]
		}
	}
	return nil
}

func (f *fieldDef) needsArguments() bool {
	for i := range f.Args {
		if f.Args[i].mandatory() {
			return true
		}
	}
	return false
}

type typeDef struct {
	Kind          string       `json:"kind"`
	Name          string       `json:"name"`
	Description   string       `json:"description"`
	Fields        []fieldDef   `json:"fields"`
	InputFields   []inputValue `json:"inputFields"`
	EnumValues    []enumValue  `json:"enumValues"`
	PossibleTypes []typeRef    `json:"possibleTypes"`
}

type enumValue struct {
	Name         string `json:"name"`
	IsDeprecated bool   `json:"isDeprecated"`
}

func (t *typeDef) composite() bool {
	return t != nil && (t.Kind == kindObject || t.Kind == kindInterface || t.Kind == kindUnion)
}

type rootRef struct {
	Name string `json:"name"`
}

type schema struct {
	QueryType        *rootRef  `json:"queryType"`
	MutationType     *rootRef  `json:"mutationType"`
	SubscriptionType *rootRef  `json:"subscriptionType"`
	Types            []typeDef `json:"types"`

	byName map[string]*typeDef
	// merged is the fields an abstract type is selected through: its own, then
	// those of every type it may turn out to be.
	merged map[string][]fieldDef
}

func (s *schema) index() {
	s.byName = make(map[string]*typeDef, len(s.Types))
	for i := range s.Types {
		s.byName[s.Types[i].Name] = &s.Types[i]
	}
	s.merged = map[string][]fieldDef{}
}

func (s *schema) lookup(name string) *typeDef { return s.byName[name] }

func rootName(root *rootRef) string {
	if root == nil {
		return ""
	}
	return root.Name
}

// operation is one of the three root types and the word a document opens with.
type operation struct {
	keyword string
	root    *typeDef
}

func (s *schema) operations() []operation {
	var operations []operation
	for _, candidate := range []struct {
		keyword string
		name    string
	}{{"query", rootName(s.QueryType)}, {"mutation", rootName(s.MutationType)}, {"subscription", rootName(s.SubscriptionType)}} {
		if root := s.lookup(candidate.name); root != nil && len(root.Fields) > 0 {
			operations = append(operations, operation{keyword: candidate.keyword, root: root})
		}
	}
	return operations
}

// fieldsOf is what can be selected on a type. An interface or a union answers
// with the fields of whatever it turns out to be, so those are offered too: the
// first declaration of a name wins, and a later one of another type is left to
// a fragment.
func (s *schema) fieldsOf(t *typeDef) []fieldDef {
	if t == nil {
		return nil
	}
	if t.Kind == kindObject {
		return t.Fields
	}
	if fields, ok := s.merged[t.Name]; ok {
		return fields
	}
	fields := append([]fieldDef{}, t.Fields...)
	seen := map[string]bool{}
	for _, f := range fields {
		seen[f.Name] = true
	}
	for _, possible := range t.PossibleTypes {
		for _, f := range s.fieldsOf(s.lookup(possible.Name)) {
			if !seen[f.Name] {
				seen[f.Name] = true
				fields = append(fields, f)
			}
		}
	}
	s.merged[t.Name] = fields
	return fields
}

// own reports whether a field is declared by the type itself rather than only by
// one of the types it may be, which is what decides whether selecting it needs a
// fragment.
func (t *typeDef) own(name string) bool {
	for i := range t.Fields {
		if t.Fields[i].Name == name {
			return true
		}
	}
	return false
}

func introspectionType(name string) bool { return strings.HasPrefix(name, "__") }

// parseSchema reads an introspection answer: the response of the query above, or
// the same document saved to a file with or without its `data` envelope.
func parseSchema(body []byte) (*schema, error) {
	var envelope struct {
		Data *struct {
			Schema *schema `json:"__schema"`
		} `json:"data"`
		Schema *schema `json:"__schema"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		return nil, fmt.Errorf("the introspection answer is not JSON: %w", err)
	}
	parsed := envelope.Schema
	if envelope.Data != nil && envelope.Data.Schema != nil {
		parsed = envelope.Data.Schema
	}
	if parsed == nil || len(parsed.Types) == 0 {
		return nil, fmt.Errorf("the answer carries no schema")
	}
	parsed.index()
	return parsed, nil
}
