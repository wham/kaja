package graphql

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/wham/kaja/v2/pkg/apps"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

type instance struct {
	app     *App
	client  *client
	schema  *schema
	methods map[string]*boundMethod
	opened  map[string]string
}

func (in *instance) parameters(call *apps.Call) map[string]string {
	if call.Parameters != nil {
		return call.Parameters
	}
	return in.opened
}

// read is the call as a document: its method, the headers that are the upstream's,
// and the query and variables written from its arguments and its selection.
func (in *instance) read(call *apps.Call) (*boundMethod, map[string]string, string, map[string]json.RawMessage, error) {
	method := in.methods[call.Method]
	if method == nil {
		return nil, nil, "", nil, fmt.Errorf("unknown method %q (the app may need to be recompiled)", call.Method)
	}

	headers, selected := takeSelection(call.Headers)
	selection, err := decodeSelection(selected)
	if err != nil {
		return nil, nil, "", nil, err
	}
	arguments, err := decodeRequest(method, call.Request)
	if err != nil {
		return nil, nil, "", nil, err
	}
	query, variables, err := buildDocument(in.schema, method.binding, arguments, selection)
	if err != nil {
		return nil, nil, "", nil, err
	}

	return method, headers, query, variables, nil
}

func (in *instance) Preview(ctx context.Context, call *apps.Call) (*apps.Report, error) {
	method, headers, query, _, err := in.read(call)
	if err != nil {
		return nil, err
	}
	parameters := in.parameters(call)
	credential := Credential(parameters)
	if strings.TrimSpace(parameters["auth"]) == AuthOAuth {
		credential = map[string]string{"Authorization": "Bearer " + apps.SignInMask}
	}
	merged := apps.MergeMetadata(headers, credential)
	if method.binding.keyword == "subscription" {
		endpoint, err := subscriptionURL(parameters)
		if err != nil {
			return nil, err
		}
		return &apps.Report{Request: http.MethodGet + " " + endpoint, RequestHeaders: merged, Notices: []string{query}}, nil
	}
	request, err := in.client.request(ctx, nil, merged)
	if err != nil {
		return nil, err
	}
	return &apps.Report{Request: http.MethodPost + " " + in.client.endpoint, RequestHeaders: flatten(request.Header), Notices: []string{query}}, nil
}

func (in *instance) Invoke(ctx context.Context, call *apps.Call) (apps.Stream, error) {
	method, headers, query, variables, err := in.read(call)
	if err != nil {
		return nil, err
	}
	parameters := in.parameters(call)
	credential, err := in.app.credential(ctx, parameters)
	if err != nil {
		return nil, err
	}
	merged := apps.MergeMetadata(headers, credential)
	if method.binding.keyword == "subscription" {
		return in.subscribe(ctx, method, parameters, query, variables, merged)
	}
	answered, body, made, err := in.client.post(ctx, query, variables, method.binding.method, merged)
	if err != nil {
		var other *notGraphQL
		if errors.As(err, &other) {
			return nil, apps.NewUnreadableResponse(http.MethodPost, in.client.endpoint, made.status, body, "The server did not answer with a GraphQL response.").
				WithHeaders(made.requestHeaders, made.responseHeaders)
		}
		return nil, err
	}

	field := method.binding.field.Name
	data, held := answered.Data[field]
	if len(answered.Errors) > 0 && (!held || isNull(data)) {
		first := answered.Errors[0]
		return nil, apps.NewRefusedCall(http.MethodPost, in.client.endpoint, made.status, errorCode(first), first.Message, body).
			WithHeaders(made.requestHeaders, made.responseHeaders)
	}

	response, err := encodeAnswer(method, answered)
	if err != nil {
		return nil, apps.NewUnreadableResponse(http.MethodPost, in.client.endpoint, made.status, body, "The response does not match the schema the app was compiled from: "+err.Error()).
			WithHeaders(made.requestHeaders, made.responseHeaders)
	}
	return apps.OneMessage(response, &apps.Report{
		RequestHeaders:  made.requestHeaders,
		ResponseHeaders: made.responseHeaders,
		Request:         http.MethodPost + " " + in.client.endpoint,
		Status:          made.status,
		StatusText:      made.statusText,
		Notices:         []string{query},
	}), nil
}

// encodeAnswer shapes one GraphQL response into the method's response message.
func encodeAnswer(method *boundMethod, answered *answer) ([]byte, error) {
	field := method.binding.field.Name
	shaped := map[string]any{}
	if data, held := answered.Data[field]; held {
		var value any
		decoder := json.NewDecoder(bytes.NewReader(data))
		decoder.UseNumber()
		if err := decoder.Decode(&value); err == nil {
			shaped[field] = value
		}
	}
	if len(answered.Errors) > 0 && field != errorsField {
		reported, _ := json.Marshal(answered.Errors)
		var value any
		_ = json.Unmarshal(reported, &value)
		shaped[errorsField] = value
	}
	encoded, err := json.Marshal(conform(method.output, shaped))
	if err != nil {
		return nil, err
	}
	message := dynamicpb.NewMessage(method.output)
	if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(encoded, message); err != nil {
		return nil, err
	}
	return proto.Marshal(message)
}

func isNull(raw json.RawMessage) bool {
	return len(raw) == 0 || string(bytes.TrimSpace(raw)) == "null"
}

// errorCode is the code an error carries in its extensions, which is where the
// servers that have one put it.
func errorCode(reported graphqlError) string {
	var extensions struct {
		Code any `json:"code"`
		Type any `json:"type"`
	}
	_ = json.Unmarshal(reported.Extensions, &extensions)
	for _, candidate := range []any{extensions.Code, extensions.Type} {
		if text, ok := candidate.(string); ok && text != "" {
			return text
		}
	}
	return "GRAPHQL_ERROR"
}

// takeSelection removes the reserved header and returns the selection it carried.
func takeSelection(headers map[string]string) (map[string]string, string) {
	rest := make(map[string]string, len(headers))
	selected := ""
	for name, value := range headers {
		if strings.EqualFold(name, SelectHeader) {
			if decoded, err := url.QueryUnescape(value); err == nil {
				selected = decoded
			}
			continue
		}
		rest[name] = value
	}
	return rest, selected
}

// decodeRequest turns the protobuf request into the arguments it stands for.
// Every generated field carries the argument's own name as its json_name, and an
// argument the script left out is absent rather than null, so the server's own
// default applies.
func decodeRequest(method *boundMethod, request []byte) (map[string]json.RawMessage, error) {
	message := dynamicpb.NewMessage(method.input)
	if len(request) > 0 {
		if err := proto.Unmarshal(request, message); err != nil {
			return nil, fmt.Errorf("decoding request: %w", err)
		}
	}
	encoded, err := protojson.Marshal(message)
	if err != nil {
		return nil, fmt.Errorf("encoding request: %w", err)
	}
	arguments := map[string]json.RawMessage{}
	if err := json.Unmarshal(encoded, &arguments); err != nil {
		return nil, fmt.Errorf("encoding request: %w", err)
	}
	return arguments, nil
}

// conform reshapes a response into what its message can hold. A schema is read
// once and a server moves on, and a custom scalar is declared a string whatever
// it turns out to send, so a value of another shape is written as the text it
// is and one with nowhere to go is dropped rather than failing the response.
func conform(descriptor protoreflect.MessageDescriptor, value map[string]any) map[string]any {
	out := make(map[string]any, len(value))
	fields := descriptor.Fields()
	for i := 0; i < fields.Len(); i++ {
		field := fields.Get(i)
		raw, ok := value[field.JSONName()]
		if !ok || raw == nil {
			continue
		}
		if field.IsList() {
			items, ok := raw.([]any)
			if !ok {
				continue
			}
			kept := make([]any, 0, len(items))
			for _, item := range items {
				if shaped, ok := conformValue(field, item); ok {
					kept = append(kept, shaped)
				}
			}
			out[field.JSONName()] = kept
			continue
		}
		if shaped, ok := conformValue(field, raw); ok {
			out[field.JSONName()] = shaped
		}
	}
	return out
}

func conformValue(field protoreflect.FieldDescriptor, raw any) (any, bool) {
	if raw == nil {
		return nil, false
	}
	switch field.Kind() {
	case protoreflect.MessageKind:
		if field.Message().FullName() == "google.protobuf.Value" {
			return raw, true
		}
		object, ok := raw.(map[string]any)
		if !ok {
			return nil, false
		}
		return conform(field.Message(), object), true
	case protoreflect.StringKind:
		switch typed := raw.(type) {
		case string:
			return typed, true
		case json.Number:
			return typed.String(), true
		}
		encoded, err := json.Marshal(raw)
		return string(encoded), err == nil
	case protoreflect.DoubleKind:
		switch typed := raw.(type) {
		case json.Number:
			return typed, true
		case float64:
			return typed, true
		case string:
			if _, err := strconv.ParseFloat(typed, 64); err == nil {
				return json.Number(typed), true
			}
		}
		return nil, false
	case protoreflect.BoolKind:
		typed, ok := raw.(bool)
		return typed, ok
	}
	return raw, true
}
