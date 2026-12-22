package graphql

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/wham/kaja/v2/pkg/apps"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/dynamicpb"
)

func subscriptionSchema() *schema {
	s := testSchema()
	s.SubscriptionType = &rootRef{Name: "Subscription"}
	s.Types = append(s.Types, typeDef{Kind: kindObject, Name: "Subscription", Fields: []fieldDef{
		{Name: "taskCreated", Type: named(kindObject, "Task"), Args: []inputValue{{Name: "project", Type: named(kindScalar, "ID")}}},
	}})
	s.index()
	return s
}

// startSubscription calls TaskCreated on a server whose socket is played by serve.
func startSubscription(t *testing.T, ctx context.Context, protocols []string, serve func(ctx context.Context, conn *websocket.Conn, r *http.Request)) (apps.Stream, *boundMethod, error) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: protocols})
		if err != nil {
			return
		}
		defer conn.CloseNow()
		serve(r.Context(), conn, r)
	}))
	t.Cleanup(server.Close)
	gen, err := generateProto(subscriptionSchema())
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
	const path = "graphql.Subscription/TaskCreated"
	message := dynamicpb.NewMessage(methods[path].input)
	if err := protojson.Unmarshal([]byte(`{"project":"p1"}`), message); err != nil {
		t.Fatal(err)
	}
	encoded, _ := proto.Marshal(message)
	in := &instance{app: New(), client: &client{endpoint: server.URL, http: server.Client()}, schema: subscriptionSchema(), methods: methods}
	stream, err := in.Invoke(ctx, &apps.Call{Method: path, Request: encoded, Headers: map[string]string{SelectHeader: "%7B%22title%22%3Atrue%7D"},
		Parameters: map[string]string{"url": server.URL, "token": "t0"}})
	return stream, methods[path], err
}

func receive(ctx context.Context, conn *websocket.Conn) frame {
	_, data, _ := conn.Read(ctx)
	var received frame
	_ = json.Unmarshal(data, &received)
	return received
}

func say(ctx context.Context, conn *websocket.Conn, text string) {
	_ = conn.Write(ctx, websocket.MessageText, []byte(text))
}

func acknowledge(ctx context.Context, conn *websocket.Conn) (init frame, subscribe frame) {
	init = receive(ctx, conn)
	say(ctx, conn, `{"type":"connection_ack"}`)
	return init, receive(ctx, conn)
}

func TestSubscriptionDeliversEventsUntilComplete(t *testing.T) {
	seen := make(chan [3]string, 1)
	pong := make(chan string, 1)
	stream, method, err := startSubscription(t, context.Background(), []string{transportProtocol}, func(ctx context.Context, conn *websocket.Conn, r *http.Request) {
		init, subscribe := acknowledge(ctx, conn)
		seen <- [3]string{r.Header.Get("Authorization"), string(init.Payload), string(subscribe.Payload)}
		say(ctx, conn, `{"type":"ping"}`)
		pong <- receive(ctx, conn).Type
		say(ctx, conn, `{"id":"1","type":"next","payload":{"data":{"taskCreated":{"title":"One"}}}}`)
		say(ctx, conn, `{"id":"1","type":"next","payload":{"data":{"taskCreated":{"title":"Two"}}}}`)
		say(ctx, conn, `{"id":"1","type":"complete"}`)
		_, _, _ = conn.Read(ctx)
	})
	if err != nil {
		t.Fatal(err)
	}
	if opening := stream.(apps.Opener).Opening(); opening.Status != http.StatusSwitchingProtocols || len(opening.ResponseHeaders) == 0 || len(opening.Notices) != 1 {
		t.Errorf("opening %+v", opening)
	}
	for _, want := range []string{"One", "Two"} {
		body, err := stream.Recv()
		if err != nil {
			t.Fatal(err)
		}
		event := dynamicpb.NewMessage(method.output)
		if err := proto.Unmarshal(body, event); err != nil {
			t.Fatal(err)
		}
		if text := protojson.Format(event); !strings.Contains(text, want) {
			t.Errorf("event %s, want %s", text, want)
		}
	}
	if _, err := stream.Recv(); !errors.Is(err, io.EOF) {
		t.Errorf("the stream ended with %v", err)
	}
	got := <-seen
	if got[0] != "Bearer t0" {
		t.Errorf("handshake credential %q", got[0])
	}
	if got[1] != `{"Authorization":"Bearer t0","headers":{"Authorization":"Bearer t0"}}` {
		t.Errorf("connection_init payload %s", got[1])
	}
	if !strings.Contains(got[2], "subscription TaskCreated") || !strings.Contains(got[2], `"variables":{"project":"p1"}`) {
		t.Errorf("subscribe payload %s", got[2])
	}
	if answer := <-pong; answer != "pong" {
		t.Errorf("a ping was answered with %q", answer)
	}
	if report := stream.Report(); report.Status != http.StatusSwitchingProtocols || !strings.HasPrefix(report.Request, "GET ws://") {
		t.Errorf("report %+v", report)
	}
}

func TestSubscriptionRefusals(t *testing.T) {
	for name, test := range map[string]struct {
		protocols     []string
		serve         func(ctx context.Context, conn *websocket.Conn)
		code, message string
	}{
		"closed before the acknowledgement": {[]string{transportProtocol}, func(ctx context.Context, conn *websocket.Conn) {
			receive(ctx, conn)
			_ = conn.Close(4403, "Forbidden")
		}, "4403", "Forbidden"},
		"an error for the operation": {[]string{transportProtocol}, func(ctx context.Context, conn *websocket.Conn) {
			acknowledge(ctx, conn)
			say(ctx, conn, `{"id":"1","type":"error","payload":[{"message":"No access","extensions":{"code":"DENIED"}}]}`)
			_, _, _ = conn.Read(ctx)
		}, "DENIED", "No access"},
		"another protocol": {nil, func(ctx context.Context, conn *websocket.Conn) { _, _, _ = conn.Read(ctx) }, "UNSUPPORTED_PROTOCOL", ""},
	} {
		t.Run(name, func(t *testing.T) {
			stream, _, err := startSubscription(t, context.Background(), test.protocols, func(ctx context.Context, conn *websocket.Conn, _ *http.Request) { test.serve(ctx, conn) })
			if err == nil {
				_, err = stream.Recv()
			}
			var upstream *apps.UpstreamError
			if !errors.As(err, &upstream) || upstream.Code != test.code || !strings.Contains(upstream.Message, test.message) {
				t.Errorf("got %v", err)
			}
		})
	}
}

func TestSubscriptionEndsWithItsCall(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	gone := make(chan struct{})
	stream, _, err := startSubscription(t, ctx, []string{transportProtocol}, func(ctx context.Context, conn *websocket.Conn, _ *http.Request) {
		acknowledge(ctx, conn)
		_, _, _ = conn.Read(context.Background())
		close(gone)
	})
	if err != nil {
		t.Fatal(err)
	}
	cancel()
	if _, err := stream.Recv(); err == nil {
		t.Error("a cancelled subscription went on")
	}
	select {
	case <-gone:
	case <-time.After(5 * time.Second):
		t.Error("the socket was left open")
	}
}

func TestSubscriptionURL(t *testing.T) {
	for _, test := range []struct{ url, override, want string }{
		{"https://example.com/graphql", "", "wss://example.com/graphql"},
		{"http://localhost:4000/graphql", "", "ws://localhost:4000/graphql"},
		{"https://example.com/graphql", "wss://live.example.com/", "wss://live.example.com/"},
		{"https://example.com/graphql", "https://live.example.com/", "wss://live.example.com/"},
	} {
		if got, err := subscriptionURL(map[string]string{"url": test.url, "subscription_url": test.override}); err != nil || got != test.want {
			t.Errorf("%s + %q = %s, %v", test.url, test.override, got, err)
		}
	}
	if _, err := subscriptionURL(map[string]string{"url": "ftp://example.com"}); err == nil {
		t.Error("ftp was accepted")
	}
}
