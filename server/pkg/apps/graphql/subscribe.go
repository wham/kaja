package graphql

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/wham/kaja/v2/pkg/apps"
)

// transportProtocol is the one subscription protocol spoken. The older "graphql-ws"
// subprotocol is a different one with different messages, whatever its name says.
const transportProtocol = "graphql-transport-ws"

// handshakeTimeout bounds what comes before the first event. After it a
// subscription lasts as long as the call does.
const handshakeTimeout = 30 * time.Second

const operationID = "1"

type frame struct {
	ID      string          `json:"id,omitempty"`
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

// subscriptionURL is where subscriptions are served: the address the app names, else
// the endpoint's own over a WebSocket.
func subscriptionURL(parameters map[string]string) (string, error) {
	address := strings.TrimSpace(parameters["subscription_url"])
	if address == "" {
		address = strings.TrimSpace(parameters["url"])
	}
	u, err := url.Parse(address)
	if err != nil {
		return "", fmt.Errorf("invalid subscription endpoint %q: %w", address, err)
	}
	switch u.Scheme {
	case "http":
		u.Scheme = "ws"
	case "https":
		u.Scheme = "wss"
	case "ws", "wss":
	default:
		return "", fmt.Errorf("unsupported URL scheme %q in the subscription endpoint %q", u.Scheme, address)
	}
	return u.String(), nil
}

// initPayload is the credential said again in the first message, since many servers
// read it there and not off the handshake. The key varies by server, so the headers are
// sent under both spellings in use: at the top, and under "headers".
func initPayload(headers map[string]string) map[string]any {
	payload := map[string]any{}
	if len(headers) == 0 {
		return payload
	}
	for name, value := range headers {
		payload[name] = value
	}
	payload["headers"] = headers
	return payload
}

type subscription struct {
	ctx      context.Context
	conn     *websocket.Conn
	endpoint string
	method   *boundMethod
	made     *exchange
	report   *apps.Report
}

func (in *instance) subscribe(ctx context.Context, method *boundMethod, parameters map[string]string, query string, variables map[string]json.RawMessage, headers map[string]string) (apps.Stream, error) {
	endpoint, err := subscriptionURL(parameters)
	if err != nil {
		return nil, err
	}
	handshake, cancel := context.WithTimeout(ctx, handshakeTimeout)
	defer cancel()

	sent := http.Header{}
	for name, value := range headers {
		sent.Set(name, value)
	}
	made := &exchange{requestHeaders: flatten(sent)}
	conn, response, err := websocket.Dial(handshake, endpoint, &websocket.DialOptions{
		HTTPHeader:   sent,
		Subprotocols: []string{transportProtocol},
	})
	if response != nil {
		made.responseHeaders = flatten(response.Header)
		made.status = response.StatusCode
		made.statusText = http.StatusText(response.StatusCode)
	}
	if err != nil {
		if response == nil || response.StatusCode == http.StatusSwitchingProtocols {
			return nil, fmt.Errorf("opening a WebSocket to %s: %w", endpoint, err)
		}
		var body []byte
		if response.Body != nil {
			body, _ = io.ReadAll(response.Body)
		}
		if response.StatusCode >= 400 {
			return nil, apps.NewUpstreamError(http.MethodGet, endpoint, response.StatusCode, body).WithHeaders(made.requestHeaders, made.responseHeaders)
		}
		return nil, apps.NewUnreadableResponse(http.MethodGet, endpoint, response.StatusCode, body,
			"The server did not open a WebSocket here. If its subscriptions are served at another address, set the app's subscription endpoint.").
			WithHeaders(made.requestHeaders, made.responseHeaders)
	}
	conn.SetReadLimit(responseLimit)

	s := &subscription{ctx: ctx, conn: conn, endpoint: endpoint, method: method, made: made, report: &apps.Report{
		RequestHeaders:  made.requestHeaders,
		ResponseHeaders: made.responseHeaders,
		Request:         http.MethodGet + " " + endpoint,
		Status:          made.status,
		StatusText:      made.statusText,
		Notices:         []string{query},
	}}
	if err := s.open(handshake, query, variables, headers); err != nil {
		conn.CloseNow()
		if ctx.Err() == nil && errors.Is(handshake.Err(), context.DeadlineExceeded) {
			return nil, fmt.Errorf("the server opened a WebSocket at %s and did not acknowledge it within %s", endpoint, handshakeTimeout)
		}
		return nil, err
	}
	return s, nil
}

func (s *subscription) open(ctx context.Context, query string, variables map[string]json.RawMessage, headers map[string]string) error {
	if s.conn.Subprotocol() != transportProtocol {
		return s.refused("UNSUPPORTED_PROTOCOL", "The server does not speak "+transportProtocol+", the one subscription protocol Kaja supports.", nil)
	}
	if err := s.write(ctx, frame{Type: "connection_init"}, initPayload(headers)); err != nil {
		return s.closed(err)
	}
	for {
		received, err := s.read(ctx)
		if err != nil {
			return err
		}
		if received.Type == "connection_ack" {
			break
		}
	}
	payload := map[string]any{"query": query, "operationName": s.method.binding.method}
	if len(variables) > 0 {
		payload["variables"] = variables
	}
	if err := s.write(ctx, frame{ID: operationID, Type: "subscribe"}, payload); err != nil {
		return s.closed(err)
	}
	return nil
}

func (s *subscription) write(ctx context.Context, message frame, payload any) error {
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		message.Payload = encoded
	}
	encoded, err := json.Marshal(message)
	if err != nil {
		return err
	}
	return s.conn.Write(ctx, websocket.MessageText, encoded)
}

// read returns the next message that isn't a keepalive.
func (s *subscription) read(ctx context.Context) (*frame, error) {
	for {
		_, data, err := s.conn.Read(ctx)
		if err != nil {
			return nil, s.closed(err)
		}
		received := &frame{}
		if err := json.Unmarshal(data, received); err != nil {
			return nil, s.refused("INVALID_MESSAGE", "The server sent something other than a "+transportProtocol+" message.", data)
		}
		switch received.Type {
		case "ping":
			if err := s.write(ctx, frame{Type: "pong"}, nil); err != nil {
				return nil, s.closed(err)
			}
		case "pong":
		default:
			return received, nil
		}
	}
}

func (s *subscription) Recv() ([]byte, error) {
	for {
		received, err := s.read(s.ctx)
		if err != nil {
			s.conn.CloseNow()
			return nil, err
		}
		if received.ID != operationID {
			continue
		}
		switch received.Type {
		case "next":
			answered := &answer{}
			if err := json.Unmarshal(received.Payload, answered); err != nil {
				s.conn.CloseNow()
				return nil, s.refused("INVALID_MESSAGE", "The server sent an event that is not a GraphQL response.", received.Payload)
			}
			message, err := encodeAnswer(s.method, answered)
			if err != nil {
				s.conn.CloseNow()
				return nil, s.refused("INVALID_MESSAGE", "The event does not match the schema the app was compiled from: "+err.Error(), received.Payload)
			}
			return message, nil
		case "error":
			s.conn.CloseNow()
			var reported []graphqlError
			if json.Unmarshal(received.Payload, &reported) != nil || len(reported) == 0 {
				return nil, s.refused("GRAPHQL_ERROR", "The server refused the subscription.", received.Payload)
			}
			return nil, s.refused(errorCode(reported[0]), reported[0].Message, received.Payload)
		case "complete":
			s.conn.Close(websocket.StatusNormalClosure, "")
			return nil, io.EOF
		}
	}
}

func (s *subscription) Opening() *apps.Report { return s.report }

func (s *subscription) Report() *apps.Report { return s.report }

// closed reads why the connection ended. A server refuses a credential by closing with
// a code and a sentence, which is all it says about it.
func (s *subscription) closed(err error) error {
	var closing websocket.CloseError
	if !errors.As(err, &closing) {
		return err
	}
	reason := closing.Reason
	if reason == "" {
		reason = "The server closed the subscription."
	}
	return s.refused(fmt.Sprint(int(closing.Code)), reason, nil)
}

func (s *subscription) refused(code, message string, body []byte) error {
	return apps.NewRefusedCall(http.MethodGet, s.endpoint, s.made.status, code, message, bytes.TrimSpace(body)).
		WithHeaders(s.made.requestHeaders, s.made.responseHeaders)
}
