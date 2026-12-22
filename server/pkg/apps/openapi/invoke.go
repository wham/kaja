package openapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"

	"github.com/wham/kaja/v2/pkg/apps"
	"github.com/wham/kaja/v2/pkg/oauth"
)

// boundMethod pairs a method's HTTP binding with the protobuf descriptors used to
// decode the request and encode the response.
type boundMethod struct {
	binding *methodBinding
	input   protoreflect.MessageDescriptor
	output  protoreflect.MessageDescriptor
}

// instance is a live opened OpenAPI app. It is a gRPC app: method calls arrive as
// protobuf, are transcoded into HTTP requests against the upstream REST API, and
// the responses are shaped back into the method's protobuf response.
type instance struct {
	baseURL string
	methods map[string]*boundMethod
	client  *http.Client
	// spec is what the credential is resolved against on every call; auth is the one
	// the app was opened with, sent by a call that carries no parameters of its own.
	spec *spec
	auth *auth
	// authorizer holds the token a scheme kaja signs in to is sent with.
	authorizer *oauth.Authorizer
	tokens     *oauth.ClientTokens
}

func (in *instance) Close() error {
	in.client.CloseIdleConnections()
	return nil
}

func (in *instance) Invoke(ctx context.Context, call *apps.Call) (apps.Stream, error) {
	method, reqJSON, authentication, err := in.read(call)
	if err != nil {
		return nil, err
	}
	exchanged := authentication != nil && authentication.kind == authClientCredentials
	unresolved := authentication
	authentication, err = authentication.withToken(ctx, in.authorizer, in.tokens, in.baseURL)
	if err != nil {
		return nil, err
	}

	ex, err := in.transcode(ctx, method.binding, reqJSON, call.Headers, authentication)
	var refused *apps.UpstreamError
	if exchanged && errors.As(err, &refused) && refused.Status == http.StatusUnauthorized {
		// A token can be revoked, or run out sooner than it said, and a new one is
		// only the id and secret away.
		in.tokens.Forget(authentication.clientCredentials)
		if authentication, err = unresolved.withToken(ctx, in.authorizer, in.tokens, in.baseURL); err != nil {
			return nil, err
		}
		ex, err = in.transcode(ctx, method.binding, reqJSON, call.Headers, authentication)
	}
	if err != nil {
		return nil, err
	}

	// Encode the JSON response back into the method's protobuf response, ignoring
	// any extra REST fields not modeled in the proto.
	respMsg := dynamicpb.NewMessage(method.output)
	unmarshal := protojson.UnmarshalOptions{DiscardUnknown: true}
	decodeErr := unmarshal.Unmarshal(ex.responseJSON, respMsg)
	if decodeErr != nil {
		// A member whose value cannot be read into the field the document maps it
		// to is dropped like a member the document never declared: a live API
		// drifts from its document field by field, and one drifted field must not
		// take the rest of the response with it.
		if pruned, changed := pruneMismatched(method.output, ex.responseJSON); changed {
			respMsg = dynamicpb.NewMessage(method.output)
			decodeErr = unmarshal.Unmarshal(pruned, respMsg)
		}
	}
	if decodeErr != nil {
		// The API answered, and what it answered is not the shape its own document
		// promises for this operation. The body is the only thing that says how it
		// differs, so it travels whole under a reason naming the message it was read
		// against - a codec error on its own names neither the call nor the answer.
		reason := fmt.Sprintf("the response is not the %s the spec declares: %v", method.output.Name(), decodeErr)
		return nil, apps.NewUnreadableResponse(ex.verb, ex.url, ex.status, ex.body, reason).
			WithHeaders(ex.requestHeaders, ex.responseHeaders)
	}
	body, err := proto.Marshal(respMsg)
	if err != nil {
		return nil, err
	}
	return apps.OneMessage(body, &apps.Report{
		RequestHeaders:  ex.requestHeaders,
		ResponseHeaders: ex.responseHeaders,
		Request:         ex.verb + " " + ex.url,
		Status:          ex.status,
		StatusText:      http.StatusText(ex.status),
	}), nil
}

// read is the call as the transcoder takes it: its method, its request in the
// proto3-JSON shape, and the auth the app's parameters say to send it with. Field
// json_names match the OpenAPI parameter/property names by construction.
func (in *instance) read(call *apps.Call) (*boundMethod, []byte, *auth, error) {
	method := in.lookup(call.Method)
	if method == nil {
		return nil, nil, nil, fmt.Errorf("unknown method %q", call.Method)
	}
	reqMsg := dynamicpb.NewMessage(method.input)
	if len(call.Request) > 0 {
		if err := proto.Unmarshal(call.Request, reqMsg); err != nil {
			return nil, nil, nil, fmt.Errorf("decoding request: %w", err)
		}
	}
	reqJSON, err := protojson.Marshal(reqMsg)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("encoding request to JSON: %w", err)
	}
	authentication := in.auth
	if call.Parameters != nil && in.spec != nil {
		authentication = authFor(in.spec, call.Parameters)
	}
	return method, reqJSON, authentication, nil
}

func (in *instance) Preview(ctx context.Context, call *apps.Call) (*apps.Report, error) {
	method, reqJSON, authentication, err := in.read(call)
	if err != nil {
		return nil, err
	}
	httpReq, fullURL, err := in.build(ctx, method.binding, reqJSON, call.Headers, authentication.masked())
	if err != nil {
		return nil, err
	}
	return &apps.Report{
		Request:        method.binding.verb + " " + fullURL,
		RequestHeaders: apps.SurfaceHeaders(httpReq.Header),
	}, nil
}

// exchange is the upstream HTTP call a method transcoded to together with what came
// back. The response body is carried verbatim beside the proto3-JSON it was shaped
// into, because a body that fails to decode is the whole of what explains why.
type exchange struct {
	verb            string
	url             string
	status          int
	body            []byte
	responseJSON    []byte
	requestHeaders  map[string]string
	responseHeaders map[string]string
}

// transcode runs the upstream REST call for a method given the proto3-JSON
// request, returning the exchange it made: the call, its status, the body verbatim
// and that body shaped into the proto3-JSON the method's response is read from.
func (in *instance) transcode(ctx context.Context, binding *methodBinding, request []byte, headers map[string]string, authentication *auth) (*exchange, error) {
	httpReq, fullURL, err := in.build(ctx, binding, request, headers, authentication)
	if err != nil {
		return nil, err
	}
	reqHeaders := apps.SurfaceHeaders(httpReq.Header)

	resp, err := in.client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("calling %s %s: %w", binding.verb, fullURL, err)
	}
	defer resp.Body.Close()
	respHeaders := apps.SurfaceHeaders(resp.Header)

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, fmt.Errorf("reading response: %w", err)
	}

	if resp.StatusCode >= 400 {
		return nil, apps.NewUpstreamError(binding.verb, fullURL, resp.StatusCode, respBody).WithHeaders(reqHeaders, respHeaders)
	}

	return &exchange{
		verb:            binding.verb,
		url:             fullURL,
		status:          resp.StatusCode,
		body:            respBody,
		responseJSON:    wrapResponse(binding.responseWrap, respBody),
		requestHeaders:  reqHeaders,
		responseHeaders: respHeaders,
	}, nil
}

// build is the upstream request a method transcodes to, and the URL it goes to.
func (in *instance) build(ctx context.Context, binding *methodBinding, request []byte, headers map[string]string, authentication *auth) (*http.Request, string, error) {
	req := map[string]json.RawMessage{}
	if len(bytes.TrimSpace(request)) > 0 {
		if err := json.Unmarshal(request, &req); err != nil {
			return nil, "", fmt.Errorf("decoding request: %w", err)
		}
	}

	path := binding.pathTemplate
	for _, name := range binding.pathParams {
		path = strings.ReplaceAll(path, "{"+name+"}", url.PathEscape(jsonScalar(req[name])))
	}

	query := url.Values{}
	for _, qp := range binding.queryParams {
		raw, ok := req[qp.name]
		if !ok {
			continue
		}
		switch qp.style {
		case "deepObject":
			// {"filter":{"model":"gpt-4"}} becomes filter[model]=gpt-4.
			var obj map[string]json.RawMessage
			if err := json.Unmarshal(bytes.TrimSpace(raw), &obj); err == nil {
				keys := make([]string, 0, len(obj))
				for k := range obj {
					keys = append(keys, k)
				}
				sort.Strings(keys)
				for _, k := range keys {
					query.Add(qp.name+"["+k+"]", jsonScalar(obj[k]))
				}
			} else if vs := jsonQueryValues(raw); len(vs) > 0 {
				query.Add(qp.name, strings.Join(vs, ","))
			}
		case "csv":
			// form style with explode=false: values are comma-joined.
			if vs := jsonQueryValues(raw); len(vs) > 0 {
				query.Add(qp.name, strings.Join(vs, ","))
			}
		default:
			for _, v := range jsonQueryValues(raw) {
				query.Add(qp.name, v)
			}
		}
	}
	authentication.applyQuery(query)

	fullURL := in.baseURL + path
	if len(query) > 0 {
		fullURL += "?" + query.Encode()
	}

	var body io.Reader
	hasBody := false
	switch {
	case binding.bodyWhole:
		// The request message is the body; there is nothing else in it.
		if raw := bytes.TrimSpace(request); len(raw) > 0 {
			body = bytes.NewReader(raw)
			hasBody = true
		}
	case binding.bodyKey != "":
		if raw, ok := req[binding.bodyKey]; ok && len(raw) > 0 && string(raw) != "null" {
			body = bytes.NewReader(raw)
			hasBody = true
		}
	}

	httpReq, err := http.NewRequestWithContext(ctx, binding.verb, fullURL, body)
	if err != nil {
		return nil, "", fmt.Errorf("building request: %w", err)
	}
	// Least specific first: the spec's auth, then the app's configured headers,
	// then the header parameters typed into this one call - so the more precise
	// statement of what to send always wins.
	authentication.applyRequest(httpReq)
	for k, v := range headers {
		httpReq.Header.Set(k, v)
	}
	for _, name := range binding.headerParams {
		if raw, ok := req[name]; ok {
			if value := jsonScalar(raw); value != "" {
				httpReq.Header.Set(name, value)
			}
		}
	}
	if httpReq.Header.Get("Accept") == "" {
		httpReq.Header.Set("Accept", "application/json")
	}
	if hasBody && httpReq.Header.Get("Content-Type") == "" {
		contentType := binding.bodyContentType
		if contentType == "" {
			contentType = "application/json"
		}
		httpReq.Header.Set("Content-Type", contentType)
	}
	return httpReq, fullURL, nil
}

// lookup finds a method by exact gRPC path, falling back to a case-insensitive
// match on the method-name segment.
func (in *instance) lookup(methodPath string) *boundMethod {
	if m, ok := in.methods[methodPath]; ok {
		return m
	}
	want := lastSegment(methodPath)
	for k, m := range in.methods {
		if strings.EqualFold(lastSegment(k), want) {
			return m
		}
	}
	return nil
}

func lastSegment(s string) string {
	if i := strings.LastIndex(s, "/"); i >= 0 {
		return s[i+1:]
	}
	return s
}

// serviceOfMethodPath returns the service-type portion of a "<service>/<Method>"
// gRPC method path.
func serviceOfMethodPath(s string) string {
	if i := strings.LastIndex(s, "/"); i >= 0 {
		return s[:i]
	}
	return s
}

// jsonScalar renders a JSON value as a plain string for use in a path or query.
func jsonScalar(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	return strings.TrimSpace(string(raw))
}

// jsonQueryValues renders a JSON value as one or more query-string values.
// Arrays are expanded into repeated values (OpenAPI form/explode style), so
// {"tags":["a","b"]} becomes tags=a&tags=b instead of a single tags=["a","b"].
func jsonQueryValues(raw json.RawMessage) []string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return nil
	}
	if trimmed[0] == '[' {
		var arr []json.RawMessage
		if err := json.Unmarshal(trimmed, &arr); err == nil {
			values := make([]string, 0, len(arr))
			for _, e := range arr {
				values = append(values, jsonScalar(e))
			}
			return values
		}
	}
	return []string{jsonScalar(trimmed)}
}

// wrapResponse shapes the upstream HTTP body into the proto3-JSON the client's
// generated message expects.
func wrapResponse(wrap string, body []byte) []byte {
	trimmed := bytes.TrimSpace(body)
	switch wrap {
	case "empty":
		return []byte("{}")
	case "array":
		if len(trimmed) == 0 {
			trimmed = []byte("[]")
		}
		out, _ := json.Marshal(map[string]json.RawMessage{"items": json.RawMessage(trimmed)})
		return out
	case "scalar":
		if len(trimmed) == 0 {
			trimmed = []byte("null")
		}
		out, _ := json.Marshal(map[string]json.RawMessage{"value": json.RawMessage(trimmed)})
		return out
	case "text":
		// The body is plain text, not JSON; carry it as a JSON string.
		out, _ := json.Marshal(map[string]string{"value": string(trimmed)})
		return out
	default: // object
		if len(trimmed) == 0 {
			return []byte("{}")
		}
		return trimmed
	}
}
