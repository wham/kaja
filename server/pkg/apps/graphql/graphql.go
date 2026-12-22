// Package graphql implements the built-in "graphql" app: it reads a server's
// schema by introspection and renders it as a proto surface kaja can browse and
// call.
//
// Each field of the Query, Mutation and Subscription types is a method whose request is the
// field's arguments. What is read off the result is a selection the script
// passes beside them, and the document that goes out is written here, per call,
// from the two.
package graphql

import (
	"context"
	_ "embed"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wham/kaja/v2/pkg/apps"
	"github.com/wham/kaja/v2/pkg/apps/openapi"
	"github.com/wham/kaja/v2/pkg/oauth"
	"github.com/wham/protoc-go/protoc"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// SelectHeader carries a call's selection to the app, as percent-encoded JSON. It
// is kaja's own and never reaches the server: the request message is the field's
// arguments and nothing else, so the selection has to travel beside it.
const SelectHeader = "X-Kaja-Select"

// callTimeout bounds one exchange with the server.
const callTimeout = 120 * time.Second

// AuthOAuth is the `auth` of an app whose credential kaja obtained by signing in.
const AuthOAuth = "oauth"

type App struct {
	authorizer *oauth.Authorizer
}

func New() *App { return &App{} }

func (a *App) WithAuthorizer(authorizer *oauth.Authorizer) *App {
	a.authorizer = authorizer
	return a
}

func (a *App) Open(ctx context.Context, parameters map[string]string, protoDir string, log func(string)) (*apps.Opened, error) {
	endpoint := strings.TrimSpace(parameters["url"])
	if endpoint == "" {
		return nil, fmt.Errorf("missing required parameter %q", "url")
	}
	if err := requireHTTPScheme(endpoint); err != nil {
		return nil, err
	}
	log("GraphQL endpoint: " + endpoint)

	client := &client{endpoint: endpoint, http: &http.Client{Timeout: callTimeout}}
	credential, err := a.credential(ctx, parameters)
	if err != nil {
		return nil, err
	}
	parsed, err := client.schema(ctx, credential)
	if err != nil {
		return nil, err
	}

	gen, err := generateProto(parsed)
	if err != nil {
		return nil, err
	}
	if err := gen.write(protoDir); err != nil {
		return nil, err
	}
	log(fmt.Sprintf("Generated %d queries, %d mutations and %d subscriptions", gen.counts["query"], gen.counts["mutation"], gen.counts["subscription"]))

	methods, compiled, err := compileMethods(protoDir, gen)
	if err != nil {
		return nil, err
	}
	return &apps.Opened{Compiled: compiled, Instance: &instance{app: a, client: client, schema: parsed, methods: methods, opened: parameters}}, nil
}

// credential is the headers an app's parameters say to send, read as each request
// is made: a sign-in's token renews itself, and a typed one may have been replaced.
func (a *App) credential(ctx context.Context, parameters map[string]string) (map[string]string, error) {
	if strings.TrimSpace(parameters["auth"]) == AuthOAuth {
		if a.authorizer == nil {
			return nil, fmt.Errorf("this kaja cannot sign in to a GraphQL server")
		}
		return a.authorizer.Credential(strings.TrimSpace(parameters["url"]))(ctx)
	}
	return Credential(parameters), nil
}

// Credential turns an app's authentication parameters into the headers a call
// carries. It is resolved here rather than in the browser, so a "${secret}" token
// is applied where kaja holds it.
func Credential(parameters map[string]string) map[string]string {
	token := strings.TrimSpace(parameters["token"])
	if token == "" {
		return nil
	}
	switch strings.TrimSpace(parameters["auth"]) {
	case "none", AuthOAuth:
		return nil
	case "apikey":
		name := strings.TrimSpace(parameters["api_key_name"])
		if name == "" {
			name = "X-API-Key"
		}
		return map[string]string{name: token}
	default:
		return map[string]string{"Authorization": "Bearer " + token}
	}
}

// signIn is a server kaja knows how to sign in to: the authorization server that
// issues its tokens and what to ask it for. A GraphQL endpoint publishes no
// resource metadata, so there is nothing to discover these from.
type signIn struct {
	issuer string
	scope  string
}

var signIns = map[string]signIn{
	// The scopes GitHub's own MCP server asks for, which is this API underneath.
	"https://api.github.com/graphql": {
		issuer: "https://github.com/login/oauth",
		scope:  "repo read:org read:user user:email read:packages write:packages read:project project gist notifications",
	},
	// Linear writes a scope list with commas.
	"https://api.linear.app/graphql": {issuer: "https://api.linear.app", scope: "read,write"},
}

// Authorization is the app's half of a sign-in.
func Authorization(parameters map[string]string) oauth.AppAuthorization {
	endpoint := strings.TrimSpace(parameters["url"])
	authorization := oauth.AppAuthorization{
		Endpoint: endpoint,
		ClientID: strings.TrimSpace(parameters["client_id"]),
		Scope:    strings.TrimSpace(parameters["scope"]),
	}
	if known, ok := signIns[oauth.Resource(endpoint)]; ok {
		authorization.Issuer = known.issuer
		if authorization.Scope == "" {
			authorization.Scope = known.scope
		}
	}
	return authorization
}

// SignInResource is the server an app signs in to, read off its parameters alone.
func SignInResource(parameters map[string]string) string {
	if strings.TrimSpace(parameters["auth"]) != AuthOAuth {
		return ""
	}
	return oauth.Resource(parameters["url"])
}

func (gen *generated) write(protoDir string) error {
	dir := filepath.Join(protoDir, "kaja")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating kaja proto directory: %w", err)
	}
	for name, content := range map[string][]byte{
		serviceFile:       []byte(gen.service),
		typesFile:         []byte(gen.types),
		optionsFile:       []byte(optionsProto),
		"kaja/http.proto": openapi.HTTPProto(),
	} {
		if err := os.WriteFile(filepath.Join(protoDir, filepath.FromSlash(name)), content, 0o644); err != nil {
			return fmt.Errorf("writing proto: %w", err)
		}
	}
	return nil
}

type boundMethod struct {
	binding *binding
	input   protoreflect.MessageDescriptor
	output  protoreflect.MessageDescriptor
}

func compileMethods(protoDir string, gen *generated) (map[string]*boundMethod, *protoc.Result, error) {
	result, files, err := apps.Compile(protoDir, serviceFile, typesFile, optionsFile, "kaja/http.proto")
	if err != nil {
		return nil, nil, err
	}
	methods := make(map[string]*boundMethod, len(gen.bindings))
	for path, bound := range gen.bindings {
		serviceName, methodName, _ := strings.Cut(path, "/")
		service, err := apps.FindService(files, serviceName)
		if err != nil {
			return nil, nil, err
		}
		method := service.Methods().ByName(protoreflect.Name(methodName))
		if method == nil {
			return nil, nil, fmt.Errorf("method %s missing from compiled descriptors", path)
		}
		methods[path] = &boundMethod{binding: bound, input: method.Input(), output: method.Output()}
	}
	return methods, result, nil
}

func requireHTTPScheme(rawURL string) error {
	u, err := url.Parse(rawURL)
	if err != nil {
		return fmt.Errorf("invalid URL %q: %w", rawURL, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("unsupported URL scheme %q in %q (only http and https are allowed)", u.Scheme, rawURL)
	}
	return nil
}
