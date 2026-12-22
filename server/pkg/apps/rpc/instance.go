package rpc

import (
	"context"
	"errors"
	"io"
	"maps"

	"github.com/wham/kaja/v2/pkg/apps"
	"github.com/wham/kaja/v2/pkg/grpc"
	"google.golang.org/grpc/status"
)

// instance forwards a call to the upstream gRPC server. It holds the address and
// nothing else: the credential arrives on the call's headers and the transport
// security on the call itself, both read from kaja.json when the call is made, so
// replacing either takes effect on the next call rather than the next compile.
type instance struct {
	url string
}

// Invoke opens the call as a server stream, whichever kind of method it names: at
// this end of the wire there is nothing to tell a unary call from a streaming one —
// the request framing is identical, and a unary method answers with the one message
// and the status that a stream of one is.
//
// The call lives as long as ctx and no longer: a stream ends when the server runs out
// or when Stop cancels it, and a deadline of kaja's own would cut a long one short at
// a number nobody chose.
func (in *instance) Invoke(ctx context.Context, call *apps.Call) (apps.Stream, error) {
	client, err := grpc.NewClientFromString(in.url, call.TLS)
	if err != nil {
		return nil, err
	}

	stream, err := client.OpenServerStream(ctx, call.Method, call.Request, call.Headers)
	if err != nil {
		return nil, err
	}
	return &forwarded{
		stream:  stream,
		request: "POST " + client.RequestURL(call.Method),
		sent:    maps.Clone(call.Headers),
	}, nil
}

// forwarded is the upstream stream as an apps.Stream. This lane is a bridge rather
// than a hop — the same call is forwarded — so what the server answered with is the
// response's own metadata rather than an exchange kaja made on its behalf.
//
// The report states the exchange all the same, because the browser's side of the
// bridge is kaja's own request and its response headers are kaja's own server's: the
// metadata the call carried upstream and the server's own answer exist nowhere else.
type forwarded struct {
	stream  *grpc.ServerStream
	request string
	sent    map[string]string
	ended   error
}

func (f *forwarded) Recv() ([]byte, error) {
	message, err := f.stream.Recv()
	if err != nil {
		f.ended = err
	}
	return message, err
}

// Opening waits for the server's own headers, which a server usually sends with its
// first message, so the wait is one Recv was about to make.
func (f *forwarded) Opening() *apps.Report {
	return &apps.Report{
		Request:         f.request,
		RequestHeaders:  f.sent,
		ResponseHeaders: f.stream.Header(),
	}
}

func (f *forwarded) Report() *apps.Report {
	metadata := f.stream.Metadata()
	report := &apps.Report{
		Metadata:        metadata,
		Request:         f.request,
		RequestHeaders:  f.sent,
		ResponseHeaders: metadata,
	}
	if f.ended != nil {
		code := 0
		if !errors.Is(f.ended, io.EOF) {
			code = int(status.Code(f.ended))
		}
		report.GRPCStatus = &code
	}
	return report
}
