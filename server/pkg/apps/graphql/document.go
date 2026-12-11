package graphql

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// argumentsKey is where a selection carries a field's arguments. No GraphQL name
// may hold a `$`, so it can never be a field.
const argumentsKey = "$args"

// document is one operation being written: the text, and the variables every
// argument travels as. Nothing a script wrote is printed into the text, so
// there is no literal to quote and no enum to tell from a string.
type document struct {
	schema       *schema
	declarations []string
	variables    map[string]json.RawMessage
}

// buildDocument writes the operation a call stands for: the root field with its
// arguments, and under it the selection the script passed.
func buildDocument(s *schema, bound *binding, arguments map[string]json.RawMessage, selection any) (string, map[string]json.RawMessage, error) {
	d := &document{schema: s, variables: map[string]json.RawMessage{}}
	call, err := d.call(bound.field, arguments, bound.field.Name)
	if err != nil {
		return "", nil, err
	}

	var body strings.Builder
	if result := s.lookup(bound.field.Type.named()); result.composite() {
		if selection == nil {
			selection = true
		}
		if err := d.selection(&body, result, selection, "    "); err != nil {
			return "", nil, err
		}
	}

	var text strings.Builder
	text.WriteString(bound.keyword + " " + bound.method)
	if len(d.declarations) > 0 {
		text.WriteString("(" + strings.Join(d.declarations, ", ") + ")")
	}
	text.WriteString(" {\n  " + call)
	if body.Len() > 0 {
		text.WriteString(" {\n" + body.String() + "  }")
	}
	text.WriteString("\n}")
	return text.String(), d.variables, nil
}

// call is a field with its arguments, each one a variable.
func (d *document) call(field *fieldDef, arguments map[string]json.RawMessage, prefix string) (string, error) {
	if len(arguments) == 0 {
		return field.Name, nil
	}
	names := make([]string, 0, len(arguments))
	for name := range arguments {
		names = append(names, name)
	}
	sort.Strings(names)
	parts := make([]string, 0, len(names))
	for _, name := range names {
		argument := field.argument(name)
		if argument == nil {
			return "", fmt.Errorf("%s takes no argument %q (it takes %s)", field.Name, name, orNothing(argumentSignature(field.Args)))
		}
		variable := d.declare(prefix, argument, arguments[name])
		parts = append(parts, name+": $"+variable)
	}
	return field.Name + "(" + strings.Join(parts, ", ") + ")", nil
}

func (d *document) declare(prefix string, argument *inputValue, value json.RawMessage) string {
	name := argument.Name
	if _, taken := d.variables[name]; taken {
		name = prefix + "_" + argument.Name
		for n := 2; ; n++ {
			if _, taken := d.variables[name]; !taken {
				break
			}
			name = fmt.Sprintf("%s_%s%d", prefix, argument.Name, n)
		}
	}
	d.variables[name] = value
	d.declarations = append(d.declarations, "$"+name+": "+argument.Type.text())
	return name
}

// selection writes what is read off a type. `true` is the type's own plain
// values; an object names fields, each `true` or a selection of its own. A field
// an abstract type only has through the types it may be is written inside a
// fragment for each of them.
func (d *document) selection(out *strings.Builder, t *typeDef, selected any, indent string) error {
	fields := d.schema.fieldsOf(t)
	picked, ok := selected.(map[string]any)
	if !ok {
		if selected != true {
			return fmt.Errorf("the selection of %s is neither true nor an object", t.Name)
		}
		picked = map[string]any{}
		for i := range fields {
			f := &fields[i]
			if d.schema.leaf(&f.Type) && !f.needsArguments() && !f.IsDeprecated && selectable(t, f) {
				picked[f.Name] = true
			}
		}
		if len(picked) == 0 {
			picked["__typename"] = true
		}
	}

	known := map[string]bool{argumentsKey: true, typenameField: true, "__typename": true}
	fragments := map[string][]string{}
	written := 0
	for i := range fields {
		f := &fields[i]
		known[f.Name] = true
		value, present := picked[f.Name]
		if !present || value == nil || value == false {
			continue
		}
		text, err := d.field(f, value, indent)
		if err != nil {
			return err
		}
		written++
		if t.Kind == kindObject || t.own(f.Name) {
			out.WriteString(indent + text + "\n")
			continue
		}
		for _, possible := range t.PossibleTypes {
			if concrete := d.schema.lookup(possible.Name); concrete != nil && concrete.own(f.Name) {
				fragments[possible.Name] = append(fragments[possible.Name], text)
			}
		}
	}
	for name := range picked {
		if !known[name] {
			return fmt.Errorf("%s has no field %q", t.Name, name)
		}
	}
	if truthy(picked[typenameField]) || truthy(picked["__typename"]) || len(fragments) > 0 || written == 0 {
		out.WriteString(indent + "__typename\n")
	}
	for _, possible := range t.PossibleTypes {
		lines := fragments[possible.Name]
		if len(lines) == 0 {
			continue
		}
		out.WriteString(indent + "... on " + possible.Name + " {\n")
		for _, line := range lines {
			out.WriteString(indent + "  " + strings.ReplaceAll(line, "\n", "\n  ") + "\n")
		}
		out.WriteString(indent + "}\n")
	}
	return nil
}

func (d *document) field(f *fieldDef, value any, indent string) (string, error) {
	nested, _ := value.(map[string]any)
	var arguments map[string]json.RawMessage
	if raw, ok := nested[argumentsKey]; ok && raw != nil {
		given, ok := raw.(map[string]any)
		if !ok {
			return "", fmt.Errorf("the %s of %s is not an object", argumentsKey, f.Name)
		}
		arguments = map[string]json.RawMessage{}
		for name, argument := range given {
			encoded, err := json.Marshal(argument)
			if err != nil {
				return "", err
			}
			arguments[name] = encoded
		}
	}
	text, err := d.call(f, arguments, f.Name)
	if err != nil {
		return "", err
	}
	result := d.schema.lookup(f.Type.named())
	if !result.composite() {
		for name := range nested {
			if name != argumentsKey {
				return "", fmt.Errorf("%s is a plain value, so it has no field %q to select", f.Name, name)
			}
		}
		return text, nil
	}
	var selected any = true
	if len(nested) > 1 || (len(nested) == 1 && arguments == nil) {
		selected = nested
	}
	var body strings.Builder
	if err := d.selection(&body, result, selected, indent+"  "); err != nil {
		return "", err
	}
	return text + " {\n" + body.String() + indent + "}", nil
}

func truthy(value any) bool { return value != nil && value != false }

func orNothing(text string) string {
	if text == "" {
		return "none"
	}
	return text
}

// decodeSelection reads the selection a call carried. Numbers stay as written,
// since they travel on as variables.
func decodeSelection(raw string) (any, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	decoder := json.NewDecoder(bytes.NewReader([]byte(raw)))
	decoder.UseNumber()
	var selection any
	if err := decoder.Decode(&selection); err != nil {
		return nil, fmt.Errorf("the selection is not JSON: %w", err)
	}
	return selection, nil
}
