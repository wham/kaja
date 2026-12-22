package graphql

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"

	"github.com/wham/kaja/v2/pkg/apps"
)

// responseLimit bounds what is read of one answer. A large API's introspection is
// a few megabytes.
const responseLimit = 64 << 20

type client struct {
	endpoint string
	http     *http.Client
}

// exchange is the HTTP call under a GraphQL one, which the Headers view states.
type exchange struct {
	requestHeaders  map[string]string
	responseHeaders map[string]string
	status          int
	statusText      string
}

type graphqlError struct {
	Message    string          `json:"message"`
	Path       []any           `json:"path,omitempty"`
	Extensions json.RawMessage `json:"extensions,omitempty"`
}

type answer struct {
	Data   map[string]json.RawMessage `json:"data"`
	Errors []graphqlError             `json:"errors"`
}

// notGraphQL is an endpoint that answered with something other than a GraphQL response.
type notGraphQL struct{ detail string }

func (e *notGraphQL) Error() string { return e.detail }

// post sends one operation. A status of 400 and up is an upstream failure; anything
// else is handed back for the caller to read, errors and all, because what a
// GraphQL error means depends on whether data came with it.
func (c *client) post(ctx context.Context, query string, variables map[string]json.RawMessage, operation string, headers map[string]string) (*answer, []byte, *exchange, error) {
	payload := map[string]any{"query": query}
	if len(variables) > 0 {
		payload["variables"] = variables
	}
	if operation != "" {
		payload["operationName"] = operation
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, nil, nil, err
	}
	request, err := c.request(ctx, encoded, headers)
	if err != nil {
		return nil, nil, nil, err
	}
	made := &exchange{requestHeaders: flatten(request.Header)}

	response, err := c.http.Do(request)
	if err != nil {
		return nil, nil, made, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, responseLimit))
	if err != nil {
		return nil, nil, made, fmt.Errorf("reading the response: %w", err)
	}
	made.responseHeaders = flatten(response.Header)
	made.status = response.StatusCode
	made.statusText = http.StatusText(response.StatusCode)

	if response.StatusCode >= 400 {
		failure := apps.NewUpstreamError(http.MethodPost, c.endpoint, response.StatusCode, body)
		if message := firstError(body); message != "" {
			failure.Message = message
		}
		return nil, body, made, failure.WithHeaders(made.requestHeaders, made.responseHeaders)
	}
	parsed := &answer{}
	if err := json.Unmarshal(body, parsed); err != nil || (parsed.Data == nil && len(parsed.Errors) == 0) {
		return nil, body, made, &notGraphQL{detail: summarize(body)}
	}
	return parsed, body, made, nil
}

func firstError(body []byte) string {
	parsed := &answer{}
	if json.Unmarshal(body, parsed) != nil || len(parsed.Errors) == 0 {
		return ""
	}
	return parsed.Errors[0].Message
}

func summarize(body []byte) string {
	text := strings.TrimSpace(string(body))
	if text == "" {
		return "the response was empty"
	}
	if len(text) > 200 {
		return text[:200] + "…"
	}
	return text
}

func (c *client) request(ctx context.Context, body []byte, headers map[string]string) (*http.Request, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	request.Header.Set("Content-Type", "application/json")
	if request.Header.Get("Accept") == "" {
		request.Header.Set("Accept", "application/graphql-response+json, application/json")
	}
	return request, nil
}

func flatten(headers http.Header) map[string]string {
	flat := make(map[string]string, len(headers))
	for name, values := range headers {
		flat[name] = strings.Join(values, ", ")
	}
	return flat
}

// schemas keeps the last few schemas read, so the form reading a server and the
// compile that follows a save are one introspection rather than two. Recompile is
// the way past it.
var schemas = struct {
	sync.Mutex
	held  map[string]*schema
	order []string
}{held: map[string]*schema{}}

const schemaCacheSize = 6

func schemaKey(endpoint string, headers map[string]string) string {
	names := make([]string, 0, len(headers))
	for name := range headers {
		names = append(names, name)
	}
	sort.Strings(names)
	sum := sha256.New()
	sum.Write([]byte(endpoint))
	for _, name := range names {
		sum.Write([]byte("\n" + name + "\n" + headers[name]))
	}
	return hex.EncodeToString(sum.Sum(nil))
}

func (c *client) schema(ctx context.Context, headers map[string]string) (*schema, error) {
	key := schemaKey(c.endpoint, headers)
	if !apps.Fresh(ctx) {
		schemas.Lock()
		held := schemas.held[key]
		schemas.Unlock()
		if held != nil {
			return held, nil
		}
	}
	read, body, _, err := c.post(ctx, introspectionQuery, nil, "IntrospectionQuery", headers)
	if err != nil {
		return nil, err
	}
	if read.Data["__schema"] == nil {
		if len(read.Errors) > 0 {
			return nil, &introspectionRefused{detail: read.Errors[0].Message}
		}
		return nil, &notGraphQL{detail: summarize(body)}
	}
	parsed, err := parseSchema(body)
	if err != nil {
		return nil, err
	}
	schemas.Lock()
	if _, ok := schemas.held[key]; !ok {
		schemas.order = append(schemas.order, key)
	}
	schemas.held[key] = parsed
	for len(schemas.order) > schemaCacheSize {
		delete(schemas.held, schemas.order[0])
		schemas.order = schemas.order[1:]
	}
	schemas.Unlock()
	return parsed, nil
}

// introspectionRefused is a GraphQL server that would not describe itself.
type introspectionRefused struct{ detail string }

func (e *introspectionRefused) Error() string {
	return "the server refused introspection: " + e.detail
}
