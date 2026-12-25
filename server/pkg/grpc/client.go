// Package grpc provides a shared gRPC client for both web and desktop environments.
package grpc

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"strings"
	"sync"

	statuspb "google.golang.org/genproto/googleapis/rpc/status"
	"google.golang.org/grpc"
	// A server that compresses what it sends answers a client that says it can read
	// it, and grpc-go says so for the compressors that are linked in - so without
	// this one a gzip response is a call refused for a reason nobody chose, and with
	// it a big response travels as the server already knows how to send it.
	_ "google.golang.org/grpc/encoding/gzip"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/anypb"
)

// connections caches one gRPC client connection per (target, TLS) pair. A
// grpc.ClientConn is safe for concurrent use and manages its own reconnection and idle
// handling, so one long-lived connection is reused instead of dialing per request.
//
// A connection is filed under the way of connecting - target and options - and keyed
// by that plus the certificate files as they stood when it was dialed, so a rotated
// certificate at the same path dials a new connection and the one dialed before it is
// closed rather than kept beside it.
var (
	connectionsMu sync.Mutex
	connections   = map[string]*connection{}
)

type connection struct {
	fingerprint string
	conn        *grpc.ClientConn
}

// MaxMessageSize is how big a message kaja will read. grpc-go's own default is four
// megabytes, which is a server's guard against what it is sent rather than a client's
// against what it asked for - and an API answering a listing with more than that is
// an API kaja refused to show rather than one it showed. How big a response is, is
// the API's business; what kaja does with a big one is the console's, which already
// has its own caps.
var MaxMessageSize = grpc.MaxCallRecvMsgSize(math.MaxInt32)

// sharedConnection returns the cached connection for the given target, dialing
// (lazily — grpc.NewClient does not block) and caching one on first use. Two apps
// pointing at one host with different certificates are two connections, so the options
// are part of the key.
func sharedConnection(target string, useTLS bool, options TLSOptions) (*grpc.ClientConn, error) {
	key, fingerprint := target, ""
	if useTLS {
		key = "tls\x00" + options.key() + "\x00" + target
		// Stat'd before the lock: the files are nobody else's to wait on.
		fingerprint = options.fingerprint()
	}

	connectionsMu.Lock()
	defer connectionsMu.Unlock()

	existing, ok := connections[key]
	if ok && existing.fingerprint == fingerprint {
		return existing.conn, nil
	}

	creds, err := options.credentials(useTLS)
	if err != nil {
		return nil, err
	}

	conn, err := grpc.NewClient(target, grpc.WithTransportCredentials(creds), grpc.WithDefaultCallOptions(grpc.ForceCodec(&grpcCodec{}), MaxMessageSize))
	if err != nil {
		return nil, fmt.Errorf("failed to create gRPC client: %w", err)
	}

	if ok {
		_ = existing.conn.Close()
	}
	connections[key] = &connection{fingerprint: fingerprint, conn: conn}
	return conn, nil
}

// grpcCodec is a gRPC codec that passes through raw bytes without modification.
type grpcCodec struct{}

func (c *grpcCodec) Marshal(v interface{}) ([]byte, error) {
	if b, ok := v.([]byte); ok {
		return b, nil
	}
	return nil, fmt.Errorf("unsupported type: %T", v)
}

func (c *grpcCodec) Unmarshal(data []byte, v interface{}) error {
	if b, ok := v.(*[]byte); ok {
		*b = data
		return nil
	}
	return fmt.Errorf("unsupported type: %T", v)
}

// Name is empty, and that is what the request's content type is read from: grpc-go
// names the content subtype after the codec, so a codec called "proto" sends
// "application/grpc+proto". The protocol allows it and no stock client sends it, so a
// server that routes on "application/grpc" alone answers it from its HTTP frontend
// instead - a 404 page, which arrives as UNIMPLEMENTED and names neither the call nor
// the reason. Google's endpoints are that server. An empty name leaves the content
// type bare, which is what every other gRPC client on the wire sends.
func (c *grpcCodec) Name() string {
	return ""
}

// Client is a gRPC client that can invoke methods on a target server.
type Client struct {
	target  string
	useTLS  bool
	options TLSOptions
}

// ShouldUseTLS reads the transport off the target URL: an "https" or "grpcs" scheme,
// or port 443.
func ShouldUseTLS(target *url.URL) bool {
	scheme := strings.ToLower(target.Scheme)
	if scheme == "https" || scheme == "grpcs" {
		return true
	}

	port := target.Port()
	if port == "443" {
		return true
	}

	// For the dns: scheme the host may carry the port, e.g. dns:kaja.tools:443 parses as
	// Opaque="kaja.tools:443".
	if target.Opaque != "" && strings.HasSuffix(target.Opaque, ":443") {
		return true
	}

	return false
}

// ToGRPCTarget normalizes a URL to a gRPC target: a dns: target passes through, and
// grpc/grpcs/http/https/bare host:port all become dns:host:port. Whether TLS is used
// is ShouldUseTLS's answer, not this one's.
func ToGRPCTarget(target *url.URL) string {
	scheme := strings.ToLower(target.Scheme)

	if scheme == "dns" {
		return target.String()
	}

	if scheme == "grpc" || scheme == "grpcs" || scheme == "http" || scheme == "https" {
		host := target.Host
		if host == "" {
			host = target.Opaque
		}
		return "dns:" + host
	}

	// Fallback: assume it is already a valid gRPC target.
	return target.String()
}

// NewClient creates a gRPC client for the given target URL. options carry what the
// URL can't say about the connection; the zero value reads the transport off the URL
// and verifies against the system roots.
func NewClient(target *url.URL, options TLSOptions) *Client {
	return &Client{
		target:  ToGRPCTarget(target),
		useTLS:  options.UseTLS(target),
		options: options,
	}
}

// RequestURL is the call as a request line names it: the HTTP/2 POST a gRPC call is,
// at the scheme the transport settled on rather than the one the address was written
// with, since a bare host:port says nothing about TLS.
func (c *Client) RequestURL(method string) string {
	if !strings.HasPrefix(method, "/") {
		method = "/" + method
	}
	scheme, port := "http", ":80"
	if c.useTLS {
		scheme, port = "https", ":443"
	}
	host := strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(c.target, "dns:"), "///"), port)
	return scheme + "://" + host + method
}

// NewClientFromString creates a new gRPC client from a target string.
// The target string can be in the form "dns:host:port" or a URL.
func NewClientFromString(target string, options TLSOptions) (*Client, error) {
	parsed, err := url.Parse(target)
	if err != nil {
		return nil, fmt.Errorf("failed to parse target URL: %w", err)
	}
	return NewClient(parsed, options), nil
}

// StatusDetails is the one -bin trailer that isn't arbitrary bytes: the protocol
// defines it as a google.rpc.Status, and it is where a gRPC API says what was wrong
// with a request beyond the code and the one sentence beside it - which field, which
// quota, how long to wait. So it is read rather than dropped, and what the client is
// shown under the name the server sent is that status as text.
const StatusDetails = "grpc-status-details-bin"

// Reserved names carry the frame rather than anything the server said: HTTP/2
// pseudo-headers, the status the transport already reports, and the content type the
// codec settled. A -bin name is base64 of arbitrary bytes, which is not a header
// anything downstream can show. A kaja-upstream name is Kaja's own channel back to the
// client, so an upstream may not write into it: a duration, an exchange and a failure
// the client reads as this process's are exactly what a server must not be able to
// state. kaja-values is the same, a value a server wrote there being one the browser
// would keep.
func reservedMetadata(name string) bool {
	switch name {
	case "content-type", "grpc-status", "grpc-message", "grpc-encoding", "grpc-accept-encoding", "trailer":
		return true
	}
	return strings.HasPrefix(name, ":") || strings.HasSuffix(name, "-bin") || strings.HasPrefix(name, "kaja-upstream") || name == "kaja-values"
}

// ResponseMetadata flattens a call's header and trailer metadata into the headers the
// client sees. Names are already lowercase; a name sent more than once is joined the
// way HTTP joins a repeated field, and a trailer restates rather than replaces a
// header of the same name.
func ResponseMetadata(header, trailer metadata.MD) map[string]string {
	flattened := map[string]string{}
	for _, md := range []metadata.MD{header, trailer} {
		for name, values := range md {
			if len(values) == 0 {
				continue
			}
			if name == StatusDetails {
				if details := readStatusDetails(values[0]); details != "" {
					flattened[name] = details
				}
				continue
			}
			if reservedMetadata(name) {
				continue
			}
			joined := strings.Join(values, ", ")
			if existing, ok := flattened[name]; ok && existing != joined {
				joined = existing + ", " + joined
			}
			flattened[name] = joined
		}
	}
	if len(flattened) == 0 {
		return nil
	}
	return flattened
}

// transportHeader is a name grpc-go writes itself: one set on a call is dropped rather
// than sent, so the server sees the transport's value or none.
func transportHeader(name string) bool {
	switch name {
	case "content-type", "user-agent", "grpc-message-type", "grpc-encoding", "grpc-message", "grpc-status", "grpc-timeout", "grpc-status-details-bin", "te":
		return true
	}
	return strings.HasPrefix(name, ":")
}

// SentMetadata is a call's headers as the server receives them: under the lowercase
// names HTTP/2 carries, and without the ones the transport keeps for itself.
func SentMetadata(headers map[string]string) map[string]string {
	sent := make(map[string]string, len(headers))
	for name, value := range headers {
		name = strings.ToLower(name)
		if !transportHeader(name) {
			sent[name] = value
		}
	}
	return sent
}

// outgoing is the metadata a call carries. A -bin name holds bytes, which a header
// can only be written as base64, so its value is decoded here and encoded again by
// the transport. One that is not base64 is sent as the bytes it was written with.
func outgoing(headers map[string]string) metadata.MD {
	md := metadata.MD{}
	for name, value := range SentMetadata(headers) {
		if strings.HasSuffix(name, "-bin") {
			value = decodeBinary(value)
		}
		md.Set(name, value)
	}
	return md
}

func decodeBinary(value string) string {
	for _, encoding := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if decoded, err := encoding.DecodeString(value); err == nil {
			return string(decoded)
		}
	}
	return value
}

// ServerStream is a call whose responses arrive one message at a time. A unary
// method is a stream of one — the frames on the wire are the same either way — so a
// caller that forwards whatever arrives never has to know which kind it is holding.
type ServerStream struct {
	stream grpc.ClientStream
}

// OpenServerStream sends a single request and hands back the stream the responses
// arrive on. The call lives as long as ctx and no longer: how long a stream runs is
// the server's to decide and the caller's to cut short, so there is no deadline of
// this client's own.
func (c *Client) OpenServerStream(ctx context.Context, method string, request []byte, headers map[string]string) (*ServerStream, error) {
	if !strings.HasPrefix(method, "/") {
		method = "/" + method
	}

	conn, err := sharedConnection(c.target, c.useTLS, c.options)
	if err != nil {
		return nil, err
	}

	if len(headers) > 0 {
		ctx = metadata.NewOutgoingContext(ctx, outgoing(headers))
	}

	stream, err := conn.NewStream(ctx, &grpc.StreamDesc{ServerStreams: true}, method)
	if err != nil {
		return nil, fmt.Errorf("failed to open stream: %w", err)
	}
	if err := sendStatus(stream.SendMsg(request), func() ([]byte, error) {
		var response []byte
		return response, stream.RecvMsg(&response)
	}); err != nil {
		return nil, fmt.Errorf("failed to send request: %w", err)
	}
	if err := stream.CloseSend(); err != nil {
		return nil, fmt.Errorf("failed to close send: %w", err)
	}

	return &ServerStream{stream: stream}, nil
}

// Recv returns the next response message, io.EOF once the server has finished.
func (s *ServerStream) Recv() ([]byte, error) {
	var response []byte
	if err := s.stream.RecvMsg(&response); err != nil {
		return nil, err
	}
	return response, nil
}

// Header is what the server opened its answer with, waited for until it arrives or the
// call ends.
func (s *ServerStream) Header() map[string]string {
	header, _ := s.stream.Header()
	return ResponseMetadata(header, nil)
}

// Metadata is what the server answered with, header and trailer read as one the way a
// unary call's is. A trailer exists only once the stream has ended, so this is read
// after Recv has reported io.EOF or a failure.
func (s *ServerStream) Metadata() map[string]string {
	header, _ := s.stream.Header()
	return ResponseMetadata(header, s.stream.Trailer())
}

// readStatusDetails renders the status a server attached to a refusal. Each detail
// is one of google.rpc's own messages, so it is read as the type it names; one this
// build doesn't know is left as its type URL rather than taking the rest with it.
func readStatusDetails(raw string) string {
	carried := &statuspb.Status{}
	if err := proto.Unmarshal([]byte(raw), carried); err != nil {
		return ""
	}
	if len(carried.GetDetails()) == 0 {
		return ""
	}

	read := make([]json.RawMessage, 0, len(carried.GetDetails()))
	for _, detail := range carried.GetDetails() {
		read = append(read, readDetail(detail))
	}
	rendered, err := json.Marshal(read)
	if err != nil {
		return ""
	}
	return string(rendered)
}

func readDetail(detail *anypb.Any) json.RawMessage {
	// The Any itself rather than the message inside it, because that is what carries
	// the type beside the fields: which of google.rpc's messages this is, is half of
	// what it says.
	if rendered, err := protojson.Marshal(detail); err == nil {
		return rendered
	}
	rendered, err := json.Marshal(map[string]string{"@type": detail.GetTypeUrl()})
	if err != nil {
		return json.RawMessage("{}")
	}
	return rendered
}
