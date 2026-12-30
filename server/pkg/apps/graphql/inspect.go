package graphql

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/wham/kaja/v2/pkg/apps"
)

// inspectTimeout is the leash on reading a server the form is asking about.
const inspectTimeout = 30 * time.Second

type ProblemKind string

const (
	ProblemTarget        ProblemKind = "target"
	ProblemUnreachable   ProblemKind = "unreachable"
	ProblemTimeout       ProblemKind = "timeout"
	ProblemUnauthorized  ProblemKind = "unauthorized"
	ProblemSignIn        ProblemKind = "signIn"
	ProblemForbidden     ProblemKind = "forbidden"
	ProblemHTTPError     ProblemKind = "httpError"
	ProblemNotGraphQL    ProblemKind = "notGraphql"
	ProblemIntrospection ProblemKind = "introspection"
	ProblemUnresolved    ProblemKind = "unresolved"
)

// Problem is a server that couldn't be read: a headline addressed to the user and
// the underlying error verbatim.
type Problem struct {
	Kind    ProblemKind
	Message string
	Detail  string
}

// Surface is how much a server turned out to expose.
type Surface struct {
	Queries       int
	Mutations     int
	Subscriptions int
}

// Inspect reads a server's schema without creating an app, so the New app form
// can say what answered.
func (a *App) Inspect(ctx context.Context, parameters map[string]string) (*Surface, *Problem) {
	endpoint := strings.TrimSpace(parameters["url"])
	if endpoint == "" {
		return nil, &Problem{Kind: ProblemTarget, Message: "Enter the server's GraphQL endpoint."}
	}
	if names := unresolvedReferences(endpoint); len(names) > 0 {
		return nil, &Problem{
			Kind:    ProblemUnresolved,
			Message: strings.Join(names, ", ") + " isn't defined here, so the server can't be read yet. Kaja reads it when the app opens.",
		}
	}
	if err := requireHTTPScheme(endpoint); err != nil {
		return nil, &Problem{Kind: ProblemTarget, Message: "That isn't an HTTP endpoint.", Detail: err.Error()}
	}
	if strings.TrimSpace(parameters["auth"]) == AuthOAuth {
		if a.authorizer == nil {
			return nil, &Problem{Kind: ProblemUnauthorized, Message: "This Kaja cannot sign in to a GraphQL server."}
		}
		if !a.authorizer.SignedIn(ctx, endpoint) {
			return nil, &Problem{Kind: ProblemSignIn, Message: "Sign in to read this server."}
		}
	}
	credential, err := a.credential(ctx, parameters)
	if err != nil {
		return nil, &Problem{Kind: ProblemUnauthorized, Message: "The sign-in could not be used.", Detail: err.Error()}
	}

	reader := &client{endpoint: endpoint, http: &http.Client{Timeout: inspectTimeout}}
	parsed, err := reader.schema(ctx, credential)
	if err != nil {
		return nil, classify(err)
	}
	gen, err := generateProto(parsed)
	if err != nil {
		return nil, &Problem{Kind: ProblemNotGraphQL, Message: "The server answered, but its schema has no queries or mutations.", Detail: err.Error()}
	}
	return &Surface{Queries: gen.counts["query"], Mutations: gen.counts["mutation"], Subscriptions: gen.counts["subscription"]}, nil
}

func classify(err error) *Problem {
	detail := err.Error()

	var upstream *apps.UpstreamError
	if errors.As(err, &upstream) {
		detail = fmt.Sprintf("%s %s returned %d %s", upstream.Method, upstream.URL, upstream.Status, upstream.StatusText)
		if message := strings.TrimSpace(upstream.Message); message != "" && message != upstream.StatusText && !strings.HasPrefix(message, "<") {
			detail += ": " + message
		}
		switch upstream.Status {
		case http.StatusUnauthorized:
			return &Problem{Kind: ProblemUnauthorized, Message: "The server requires authentication.", Detail: detail}
		case http.StatusForbidden:
			return &Problem{Kind: ProblemForbidden, Message: "The server refused the request. It may require authentication.", Detail: detail}
		case http.StatusNotFound, http.StatusMethodNotAllowed:
			return &Problem{Kind: ProblemNotGraphQL, Message: "Nothing is serving GraphQL at that path. Most servers end in /graphql.", Detail: detail}
		}
		return &Problem{Kind: ProblemHTTPError, Message: fmt.Sprintf("The server answered %d %s.", upstream.Status, upstream.StatusText), Detail: detail}
	}

	var refused *introspectionRefused
	if errors.As(err, &refused) {
		return &Problem{Kind: ProblemIntrospection, Message: "The server supports GraphQL but didn't return its schema. It may require authentication.", Detail: refused.detail}
	}
	var other *notGraphQL
	if errors.As(err, &other) {
		return &Problem{Kind: ProblemNotGraphQL, Message: "That endpoint answered, but not with GraphQL.", Detail: detail}
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return &Problem{Kind: ProblemTimeout, Message: "The server didn't answer in time.", Detail: detail}
	}
	return &Problem{Kind: ProblemUnreachable, Message: "The server couldn't be reached.", Detail: detail}
}

func unresolvedReferences(endpoint string) []string {
	var names []string
	for _, match := range variableReference.FindAllStringSubmatch(endpoint, -1) {
		names = append(names, match[1])
	}
	return names
}

var variableReference = regexp.MustCompile(`\$\{([A-Za-z_][A-Za-z0-9_]*)\}`)
