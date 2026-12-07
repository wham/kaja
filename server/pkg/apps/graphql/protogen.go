package graphql

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode"
)

const (
	protoPackage = "graphql"
	typesPackage = "types"
	serviceFile  = "graphql.proto"
	typesFile    = "types.proto"
	optionsFile  = "kaja/graphql.proto"

	// errorMessage is how a response carries the errors the server sent beside its data.
	errorMessage = "GraphQLError"
	errorsField  = "errors"
	// typenameField is `__typename`, under a name a script can write.
	typenameField = "typename"

	valueType = "google.protobuf.Value"

	maxEnumValues = 60
	// maxDefaultFields bounds the selection a generated call starts from.
	maxDefaultFields = 10
)

// optionsProto declares the one mark that is GraphQL's own. The rest are the ones
// an HTTP app already writes.
const optionsProto = `syntax = "proto3";

package kaja;

import "google/protobuf/descriptor.proto";

extend google.protobuf.MethodOptions {
  // The selection a generated call starts from, as the JSON of the object a
  // script passes. Set on a method whose result has fields to select, which is
  // what says the method takes a selection at all.
  string graphql_select = 79101;
}
`

// binding is what a generated method stands for: a field of one of the root types.
type binding struct {
	keyword string
	method  string
	field   *fieldDef
}

type generated struct {
	service          string
	types            string
	serviceTypeNames []string
	bindings         map[string]*binding
	counts           map[string]int
}

type generator struct {
	schema *schema
	// roots are the operation types, which are services rather than messages
	// unless something returns one.
	roots      map[string]bool
	referenced map[string]bool
}

// generateProto writes a schema out as the proto surface kaja compiles: a service
// per operation type with a method per root field, and a message per type. The
// messages are a package of their own, because a schema is free to hand its Query
// type back from a field and proto keeps services and messages in one namespace.
func generateProto(s *schema) (*generated, error) {
	operations := s.operations()
	if len(operations) == 0 {
		return nil, fmt.Errorf("the schema declares no queries or mutations")
	}
	g := &generator{schema: s, roots: map[string]bool{}, referenced: map[string]bool{}}
	for _, op := range operations {
		g.roots[op.root.Name] = true
	}
	for i := range s.Types {
		t := &s.Types[i]
		for _, f := range t.Fields {
			g.referenced[f.Type.named()] = true
			for _, a := range f.Args {
				g.referenced[a.Type.named()] = true
			}
		}
		for _, f := range t.InputFields {
			g.referenced[f.Type.named()] = true
		}
	}

	out := &generated{bindings: map[string]*binding{}, counts: map[string]int{}}
	var service strings.Builder
	service.WriteString("syntax = \"proto3\";\n\npackage " + protoPackage + ";\n\n")
	service.WriteString("import \"google/protobuf/struct.proto\";\nimport \"kaja/http.proto\";\nimport \"" + optionsFile + "\";\nimport \"" + typesFile + "\";\n\n")
	fmt.Fprintf(&service, "// One of the errors a server sent beside its data.\nmessage %s {\n  optional string message = 1 [json_name = \"message\"];\n  // Where in the response the error applies.\n  repeated string path = 2 [json_name = \"path\"];\n  %s extensions = 3 [json_name = \"extensions\"];\n}\n", errorMessage, valueType)

	var messages strings.Builder
	for _, op := range operations {
		serviceName := pascal(op.keyword)
		out.serviceTypeNames = append(out.serviceTypeNames, protoPackage+"."+serviceName)
		fmt.Fprintf(&service, "\nservice %s {\n", serviceName)
		taken := map[string]bool{}
		for i := range op.root.Fields {
			field := &op.root.Fields[i]
			method := unique(taken, methodName(field.Name))
			request := serviceName + method + "Request"
			response := serviceName + method + "Response"
			out.bindings[protoPackage+"."+serviceName+"/"+method] = &binding{keyword: op.keyword, method: method, field: field}
			out.counts[op.keyword]++

			writeComment(&service, field.Description, "  ")
			stream := ""
			if op.keyword == "subscription" {
				stream = "stream "
			}
			fmt.Fprintf(&service, "  rpc %s(%s) returns (%s%s) {\n", method, request, stream, response)
			fmt.Fprintf(&service, "    option (kaja.http_request) = %q;\n", op.keyword+" "+field.Name)
			if selection := g.defaultSelection(s.lookup(field.Type.named()), 0); selection != "" {
				fmt.Fprintf(&service, "    option (kaja.graphql_select) = %q;\n", selection)
			}
			if field.IsDeprecated {
				service.WriteString("    option deprecated = true;\n")
			}
			service.WriteString("  }\n")

			fmt.Fprintf(&messages, "\nmessage %s {\n", request)
			for n := range field.Args {
				g.writeInput(&messages, &field.Args[n], n+1, typesPackage+".")
			}
			messages.WriteString("}\n")

			fmt.Fprintf(&messages, "\nmessage %s {\n", response)
			g.writeField(&messages, field.Name, &field.Type, 1, typesPackage+".", "")
			if field.Name != errorsField {
				fmt.Fprintf(&messages, "  // What the server reported beside the data, where it reported anything.\n  repeated %s %s = 2 [json_name = %q];\n", errorMessage, errorsField, errorsField)
			}
			messages.WriteString("}\n")
		}
		service.WriteString("}\n")
	}
	service.WriteString(messages.String())
	out.service = service.String()
	out.types = g.renderTypes()
	return out, nil
}

func (g *generator) renderTypes() string {
	var b strings.Builder
	b.WriteString("syntax = \"proto3\";\n\npackage " + protoPackage + "." + typesPackage + ";\n\n")
	b.WriteString("import \"google/protobuf/struct.proto\";\nimport \"kaja/http.proto\";\n")
	for i := range g.schema.Types {
		t := &g.schema.Types[i]
		if introspectionType(t.Name) || (g.roots[t.Name] && !g.referenced[t.Name]) {
			continue
		}
		switch t.Kind {
		case kindObject, kindInterface, kindUnion:
			b.WriteString("\n")
			writeComment(&b, t.Description, "")
			fmt.Fprintf(&b, "message %s {\n", t.Name)
			fields := g.schema.fieldsOf(t)
			named := false
			for n := range fields {
				f := &fields[n]
				named = named || f.Name == typenameField
				doc := f.Description
				if signature := argumentSignature(f.Args); signature != "" {
					doc = strings.TrimSpace(doc + "\n\n$args: { " + signature + " }")
				}
				if f.IsDeprecated && strings.TrimSpace(f.DeprecationReason) != "" {
					doc = strings.TrimSpace(doc + "\n\nDeprecated: " + strings.TrimSpace(f.DeprecationReason))
				}
				writeComment(&b, doc, "  ")
				options := ""
				if f.IsDeprecated {
					options = ", deprecated = true"
				}
				g.writeField(&b, f.Name, &f.Type, n+1, "", options)
			}
			if !named {
				fmt.Fprintf(&b, "  // The name of the type this turned out to be.\n  optional string %s = %d [json_name = \"__typename\"];\n", typenameField, len(fields)+1)
			}
			b.WriteString("}\n")
		case kindInputObject:
			b.WriteString("\n")
			writeComment(&b, t.Description, "")
			fmt.Fprintf(&b, "message %s {\n", t.Name)
			for n := range t.InputFields {
				g.writeInput(&b, &t.InputFields[n], n+1, "")
			}
			b.WriteString("}\n")
		}
	}
	return b.String()
}

func (g *generator) writeInput(b *strings.Builder, input *inputValue, number int, qualifier string) {
	doc := input.Description
	if input.DefaultValue != nil {
		doc = strings.TrimSpace(doc + "\n\nDefault: " + *input.DefaultValue)
	}
	writeComment(b, doc, "  ")
	options := ""
	if input.mandatory() {
		options = ", (kaja.http_required) = true"
	}
	g.writeField(b, input.Name, &input.Type, number, qualifier, options)
}

// writeField is one field of a message. Every scalar is `optional`: presence is
// what keeps a field nobody selected from being drawn as its zero, and what lets
// a zero the script wrote reach the server.
func (g *generator) writeField(b *strings.Builder, name string, ref *typeRef, number int, qualifier string, options string) {
	typ, repeated := g.protoType(ref, qualifier)
	label := ""
	switch {
	case repeated:
		label = "repeated "
	case typ == "string" || typ == "double" || typ == "bool":
		label = "optional "
	}
	if values := g.enumValues(ref); len(values) > 0 {
		for _, value := range values {
			options += fmt.Sprintf(", (kaja.enum_values) = %q", value)
		}
	}
	fmt.Fprintf(b, "  %s%s %s = %d [json_name = %q%s];\n", label, typ, name, number, name, options)
}

// protoType maps a GraphQL type onto proto. Int and Float are both a double,
// since a JSON number has no size and an id counted past int32 is common. A
// custom scalar is the string most of them are, except the ones named for
// holding any JSON.
func (g *generator) protoType(ref *typeRef, qualifier string) (string, bool) {
	depth := ref.listDepth()
	if depth > 1 {
		return valueType, false
	}
	named := g.schema.lookup(ref.named())
	typ := "string"
	switch {
	case named == nil:
	case named.Kind == kindScalar:
		switch named.Name {
		case "Int", "Float":
			typ = "double"
		case "Boolean":
			typ = "bool"
		default:
			if jsonScalar(named.Name) {
				typ = valueType
			}
		}
	case named.Kind == kindEnum:
	default:
		typ = qualifier + named.Name
	}
	return typ, depth == 1
}

func (g *generator) enumValues(ref *typeRef) []string {
	named := g.schema.lookup(ref.named())
	if named == nil || named.Kind != kindEnum || len(named.EnumValues) > maxEnumValues {
		return nil
	}
	values := make([]string, 0, len(named.EnumValues))
	for _, value := range named.EnumValues {
		values = append(values, value.Name)
	}
	return values
}

// jsonScalar reports a custom scalar that holds any JSON rather than a string.
func jsonScalar(name string) bool {
	switch strings.ToLower(name) {
	case "json", "jsonobject", "jsonb", "any", "object", "map", "dict", "hash":
		return true
	}
	return false
}

func (s *schema) leaf(ref *typeRef) bool {
	named := s.lookup(ref.named())
	return named == nil || named.Kind == kindScalar || named.Kind == kindEnum
}

// defaultSelection is where a generated call starts: the fields of the result
// that are plain values and need no arguments. A type with none - a connection,
// a payload - is entered one level, through `nodes` where it has them.
func (g *generator) defaultSelection(t *typeDef, depth int) string {
	if !t.composite() {
		return ""
	}
	var parts []string
	fields := g.schema.fieldsOf(t)
	for i := range fields {
		f := &fields[i]
		if f.IsDeprecated || f.needsArguments() || !g.schema.leaf(&f.Type) || !selectable(t, f) {
			continue
		}
		parts = append(parts, quoteKey(f.Name)+":true")
		if len(parts) == maxDefaultFields {
			break
		}
	}
	if len(parts) == 0 && depth < 2 {
		for i := range fields {
			f := &fields[i]
			if f.IsDeprecated || f.needsArguments() || g.schema.leaf(&f.Type) || !selectable(t, f) {
				continue
			}
			inner := g.defaultSelection(g.schema.lookup(f.Type.named()), depth+1)
			if inner == "" {
				continue
			}
			if f.Name == "nodes" {
				parts = []string{quoteKey(f.Name) + ":" + inner}
				break
			}
			if len(parts) < 3 {
				parts = append(parts, quoteKey(f.Name)+":"+inner)
			}
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return "{" + strings.Join(parts, ",") + "}"
}

// selectable keeps a default selection to the fields a type declares itself, so
// the call a click writes never opens on a page of fragments.
func selectable(t *typeDef, f *fieldDef) bool {
	return t.Kind == kindObject || t.own(f.Name)
}

func quoteKey(name string) string {
	encoded, _ := json.Marshal(name)
	return string(encoded)
}

func argumentSignature(args []inputValue) string {
	parts := make([]string, 0, len(args))
	for i := range args {
		part := args[i].Name + ": " + args[i].Type.text()
		if args[i].DefaultValue != nil {
			part += " = " + *args[i].DefaultValue
		}
		parts = append(parts, part)
	}
	return strings.Join(parts, ", ")
}

// methodName is a root field as a method: its own name, capitalized.
func methodName(field string) string {
	trimmed := strings.TrimLeft(field, "_")
	if trimmed == "" {
		return "Field"
	}
	runes := []rune(trimmed)
	runes[0] = unicode.ToUpper(runes[0])
	return string(runes)
}

func pascal(word string) string {
	return strings.ToUpper(word[:1]) + word[1:]
}

func unique(taken map[string]bool, name string) string {
	candidate := name
	for i := 2; taken[candidate]; i++ {
		candidate = fmt.Sprintf("%s%d", name, i)
	}
	taken[candidate] = true
	return candidate
}

func writeComment(out *strings.Builder, doc string, indent string) {
	doc = strings.TrimSpace(doc)
	if doc == "" {
		return
	}
	for _, line := range strings.Split(doc, "\n") {
		line = strings.TrimRight(line, " \t\r")
		if line == "" {
			out.WriteString(indent + "//\n")
			continue
		}
		out.WriteString(indent + "// " + line + "\n")
	}
}
