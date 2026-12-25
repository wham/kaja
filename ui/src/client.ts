import { GrpcWebFetchTransport } from "@protobuf-ts/grpcweb-transport";
import { stackIntercept } from "@protobuf-ts/runtime-rpc";
import type { RpcMetadata, RpcTransport } from "@protobuf-ts/runtime-rpc";
import { APP_HEADER, appHeaders, appType, HEADER_META_PREFIX, isAppHeader, isPreviewHeader, mergeHeaders, PREVIEW_HEADER, transportHeaders } from "./appTypes";
import { Call, CallOptions, callResponseHeaders, Kaja, MethodCall, MethodCallHeaders, RunStoppedError, StepRef, StreamCall } from "./kaja";
import { rpcErrorMessage } from "./rpcMessage";
import { TOOL_ERROR_CODE, ToolFailure, UPSTREAM_TRAILER, decodeTrailerValue, parseUpstream } from "./upstream";
import { Client, AppRef, Methods, Service } from "./apps";
import { APP_OF } from "./rateLimit";
import type { CallPreview } from "./blocks";
import type { Reflection } from "./protoReflection";
import { browserValuesInterceptor, VALUES_TRAILER } from "./browserValues";
import { MessageFeed } from "./messageFeed";
import { readsOnly } from "./phone";
import { getBaseUrlForApp, GRPC_WEB_FORMAT } from "./server/connection";
import { STOPPED_CODE, STOPPED_MESSAGE, unsupportedReason, UNSUPPORTED_CODE } from "./streaming";
import { uuidV4 } from "./uuid";
import { defaultSelection, graphqlFailure, resultType, SELECT_HEADER, wireSelection } from "./graphqlSelect";

// absorbReserved routes kaja-upstream onto the call, from the header a stream opens
// with or from the trailer a call ends with. It is Kaja's own
// out-of-band channel — what Kaja measured or exchanged upstream, never a header the
// server sent — so it is consumed rather than shown as a response header. The failure
// it may carry is left where it is: it is already the call's error. kaja-values is the
// browser's store, kept by the transport before the call gets here.
function absorbReserved(methodCall: MethodCall, key: string, value: unknown): boolean {
  if (key === VALUES_TRAILER) return true;
  if (key !== UPSTREAM_TRAILER) return false;
  const upstream = parseUpstream(value);
  if (upstream) {
    methodCall.upstreamRequestHeaders = upstream.requestHeaders;
    methodCall.upstreamResponseHeaders = upstream.responseHeaders;
    methodCall.requestLine = upstream.request;
    methodCall.responseStatus = upstream.status;
    methodCall.responseStatusText = upstream.statusText;
    methodCall.grpcStatus = upstream.grpcStatus;
    methodCall.notices = upstream.notices;
    methodCall.upstreamDurationMs = upstream.durationMs;
  }
  return true;
}

function collectResponseHeaders(methodCall: MethodCall, headers?: RpcMetadata, trailers?: RpcMetadata): void {
  const responseHeaders: MethodCallHeaders = {};
  const absorb = (meta: RpcMetadata | undefined, read: (value: unknown) => string) => {
    if (!meta) return;
    for (const [key, value] of Object.entries(meta)) {
      if (!absorbReserved(methodCall, key, value)) {
        responseHeaders[key] = read(value);
      }
    }
  };
  // A response header arrives as the transport read it; a trailer arrives percent-
  // encoded, because that is how kaja wrote it into a block read back as Latin-1.
  absorb(headers, String);
  absorb(trailers, decodeTrailerValue);
  methodCall.responseHeaders = responseHeaders;
}

// applyErrorMetadata routes a failed call's response metadata to the Headers view,
// where headers belong whether or not the call succeeded — a 401 is exactly when they
// matter. The kaja trailers become the upstream hop; what a server sent of its own
// becomes the response headers, carried on the RpcError.
function applyErrorMetadata(methodCall: MethodCall, error: unknown): void {
  const metaRecord = errorMeta(error);
  if (!metaRecord) return;

  const responseHeaders: MethodCallHeaders = {};
  for (const [key, value] of Object.entries(metaRecord)) {
    if (!absorbReserved(methodCall, key, value)) {
      responseHeaders[key] = decodeTrailerValue(value);
    }
  }
  if (Object.keys(responseHeaders).length > 0) {
    methodCall.responseHeaders = responseHeaders;
  }
}

// One transport, and no choice inside it: whatever an app talks to upstream, the call
// kaja is handed is gRPC-Web over the page's own origin — which on the desktop is the
// mux the app mounts behind its webview's scheme.
export function createClient(
  service: Service,
  reflection: Reflection,
  appRef: AppRef,
  transport: RpcTransport = new GrpcWebFetchTransport({ baseUrl: getBaseUrlForApp(), format: GRPC_WEB_FORMAT, interceptors: [browserValuesInterceptor] }),
): Client {
  const serviceType = reflection.services.get(service.typeName);

  // The headers of one call, on their way to the door. They carry the X-Header-
  // prefix: their ${NAME} references travel unexpanded, since the value behind one may
  // be kaja's to hold and the browser's never to read, and the Go side resolves them
  // where it applies the app's own credential.
  const requestMeta = (requestHeaders: MethodCallHeaders): RpcMetadata => {
    const meta: RpcMetadata = {};
    for (const [name, value] of Object.entries(transportHeaders(appRef.configuration, requestHeaders))) {
      meta[HEADER_META_PREFIX + name] = value;
    }
    return meta;
  };

  const mcp = appType(appRef.configuration) === "mcp";
  const graphql = appType(appRef.configuration) === "graphql";

  // What a method needs that the run has no say in, resolved once rather than per run.
  const prepared = service.methods
    .map((method) => ({
      method,
      unsupported: unsupportedReason(method, appType(appRef.configuration)),
      isServerStreaming: method.serverStreaming && !method.clientStreaming,
      info: serviceType?.methods.find((m) => m.name === method.name),
    }))
    .map((entry) => ({ ...entry, selects: defaultSelection(entry.info?.options) !== undefined }));

  // Bound methods are kept per run rather than rebuilt per import, and weakly, so a
  // run's bindings go when the run's Kaja does.
  const bound = new WeakMap<Kaja, Methods>();

  const bind = (kaja: Kaja): Methods => {
    const methods: Methods = {};
    // Read rather than captured, so a renamed app still answers for its own budget.
    Object.defineProperty(methods, APP_OF, { get: () => appRef.configuration.name });
    for (const { method, unsupported, isServerStreaming, info, selects } of prepared) {
      const newMethodCall = (input: any, requestHeaders: MethodCallHeaders, at: StepRef | undefined): MethodCall => ({
        id: uuidV4(),
        appName: appRef.configuration.name,
        service,
        method,
        input,
        requestHeaders,
        timestamp: Date.now(),
        at,
      });

      const callMeta = (requestHeaders: MethodCallHeaders, selection: unknown): RpcMetadata => {
        const meta = requestMeta(requestHeaders);
        // Percent-encoded, since a header is not a place for whatever a string argument holds.
        if (selection !== undefined && info)
          meta[HEADER_META_PREFIX + SELECT_HEADER] = encodeURIComponent(JSON.stringify(wireSelection(resultType(info.O), selection)));
        return meta;
      };

      // What the call would send, asked of the door, which builds the request and sends
      // nothing. The headers as written are what is known without it.
      const preview = async (input: any, selection: unknown, callOptions: CallOptions | undefined): Promise<CallPreview> => {
        const requestHeaders = mergeHeaders(appHeaders(appRef.configuration), callOptions?.headers);
        if (unsupported || !info) return { headers: requestHeaders };
        try {
          const meta = callMeta(requestHeaders, selection);
          meta[HEADER_META_PREFIX + PREVIEW_HEADER] = "1";
          const abort = kaja._internal.abortSignal;
          const options = transport.mergeOptions({ meta, ...(abort ? { abort } : {}) });
          const call = stackIntercept<any, any>("unary", transport, info, options, info.I.create(input));
          const upstream = parseUpstream((await call.trailers)[UPSTREAM_TRAILER]);
          return { line: upstream?.request, headers: upstream?.requestHeaders ?? requestHeaders, notices: upstream?.notices };
        } catch {
          return { headers: requestHeaders };
        }
      };

      const send = async (
        input: any,
        selection: unknown,
        callOptions: CallOptions | undefined,
        hold: (methodCall: MethodCall) => void,
        at: StepRef | undefined,
        feed: MessageFeed | undefined,
        cleared: boolean,
      ) => {
        // The app's headers with the call's own laid over them, shown as written — with
        // their ${NAME} references intact, since the Headers view reads better that way and
        // the values behind them stay outside the browser.
        const requestHeaders = mergeHeaders(appHeaders(appRef.configuration), callOptions?.headers);

        if (kaja._internal.abortSignal?.aborted) {
          feed?.end();
          throw new RunStoppedError();
        }

        // Refused here rather than by the transport, which would describe itself where
        // the limit is Kaja's. It is still a row, because the script did make the call.
        if (unsupported) {
          const refused = newMethodCall(input, requestHeaders, at);
          hold(refused);
          refused.error = { message: unsupported, code: UNSUPPORTED_CODE };
          kaja._internal.methodCallUpdate(refused);
          return undefined;
        }

        // Before the call exists, which is the whole of why a held call costs the log
        // nothing and the percentiles nothing: no row is written and no clock is started
        // until the budget lets it through. Resolves immediately unless this run asked
        // for a limiter on this app.
        if (!cleared) {
          try {
            await kaja._hold(`${service.name}.${method.name}`, input, at, !readsOnly(method), () => preview(input, selection, callOptions));
          } catch (error) {
            // Or a loop reading the stream waits for a message that is never coming.
            feed?.end();
            throw error;
          }
        }
        await kaja._internal.acquireRateLimit(appRef.configuration.name);

        const methodCall = newMethodCall(input, requestHeaders, at);
        hold(methodCall);
        kaja._internal.methodCallUpdate(methodCall);

        const startedAt = performance.now();
        const elapsed = () => Math.round(performance.now() - startedAt);

        try {
          // The signal belongs to the run these methods were bound for, so Stop reaches the
          // calls of that run and no others.
          const abort = feed ? feed.follow(kaja._internal.abortSignal) : kaja._internal.abortSignal;
          // A request is a hand-written object literal, so it is routinely partial: a deleted
          // field, or a oneof left unset, reaches the serializer as `undefined` and fails there
          // with an error that names neither. create() fills those in with the zero values the
          // wire format omits anyway. The literal itself stays on the method call, so the
          // console and the value completions keep showing what was actually written.
          if (!info) throw new Error(`${service.name}.${method.name} is not on the app's ${service.typeName}`);
          const message = info.I.create(input);
          const meta = callMeta(requestHeaders, selection);
          const options = transport.mergeOptions({ meta, ...(abort ? { abort } : {}) });
          methodCall.inputTypeName = info.I.typeName;
          methodCall.inputType = info.I;
          methodCall.outputTypeName = info.O.typeName;
          methodCall.outputType = info.O;

          if (isServerStreaming) {
            const call = stackIntercept<any, any>("serverStreaming", transport, info, options, message);
            methodCall.streamOutputs = [];
            let failure: MethodCall["error"];
            // Read as the stream opens: one that is let go of never gets a trailer.
            call.headers.then(
              (headers) => {
                collectResponseHeaders(methodCall, headers);
                kaja._internal.methodCallUpdate(methodCall);
              },
              () => {},
            );

            for await (const message of call.responses) {
              // Appended, not copied: the console holds this object rather than a snapshot, so
              // rebuilding the array per message would be quadratic for a stream nothing reads
              // differently.
              methodCall.streamOutputs.push(message);
              methodCall.output = message;
              if (graphql) failure ??= graphqlFailure(message);
              feed?.push(message);
              kaja._internal.methodCallUpdate(methodCall);
            }
            methodCall.error = failure;
            methodCall.streamComplete = true;
            methodCall.durationMs = elapsed();

            const [headers, trailers] = await Promise.all([call.headers, call.trailers]);
            collectResponseHeaders(methodCall, headers, trailers);
          } else {
            const call = stackIntercept<any, any>("unary", transport, info, options, message);
            const [response, headers, trailers] = await Promise.all([call.response, call.headers, call.trailers]);
            methodCall.durationMs = elapsed();
            methodCall.output = response;
            methodCall.error = toolFailure(mcp, response) ?? (graphql ? graphqlFailure(response) : undefined);

            collectResponseHeaders(methodCall, headers, trailers);
          }
        } catch (error: any) {
          methodCall.durationMs = elapsed();
          // A stream somebody let go of has ended, since stopping one is the usual way it does.
          if (feed?.cancelled) {
            methodCall.streamOutputs ??= [];
            methodCall.streamComplete = true;
          } else if (kaja._internal.abortSignal?.aborted) {
            // The transport's CANCELLED is how it travelled, not what happened.
            methodCall.error = { message: STOPPED_MESSAGE, code: STOPPED_CODE };
          } else {
            methodCall.error = callError(error);
            applyErrorMetadata(methodCall, error);
          }
        } finally {
          feed?.end();
        }
        if (methodCall.error !== undefined) methodCall.missingVariables = kaja._internal.missingVariables(methodCall.appName);

        kaja._internal.methodCallUpdate(methodCall);

        return methodCall.output;
      };

      // A call is handed back rather than made: it goes out when the script awaits it, or
      // at the end of the tick if nothing has claimed it. Everything above happens when the
      // call starts, its log row included, so a call that was never approved was never
      // anywhere. The method call is held as it is made, which is what lets the call hand
      // back the headers it was answered with.
      // A method that takes a selection takes it second, ahead of the options.
      methods[method.name] = (input: any, second?: unknown, third?: CallOptions) => {
        const callOptions = selects ? third : (second as CallOptions | undefined);
        const selection = selects ? second : undefined;
        refuseReservedHeaders(callOptions);
        let methodCall: MethodCall | undefined;
        const label = `${service.name}.${method.name}`;
        const feed = isServerStreaming ? new MessageFeed() : undefined;
        const start = (at: StepRef | undefined, cleared: boolean) => send(input, selection, callOptions, (made) => (methodCall = made), at, feed, cleared);
        const readHeaders = () => callResponseHeaders(methodCall);
        const describe = () => preview(input, selection, callOptions);
        return feed ? new StreamCall(label, input, start, readHeaders, feed, describe) : new Call(label, input, start, readHeaders, describe);
      };
    }
    return methods;
  };

  return {
    methodsFor(kaja: Kaja): Methods {
      const held = bound.get(kaja);
      if (held) return held;
      const methods = bind(kaja);
      bound.set(kaja, methods);
      return methods;
    },
  };
}

// The reserved header is how a call finds its app — the credential and the transport
// security kaja holds for it are looked up by that name — so a call written to set it
// is refused where it is written rather than sent somewhere else's credential.
function refuseReservedHeaders(callOptions: CallOptions | undefined): void {
  for (const name of Object.keys(callOptions?.headers ?? {})) {
    if (isAppHeader(name)) {
      throw new Error(`${APP_HEADER} is kaja's own: it names the app a call belongs to and cannot be set on a call.`);
    }
    if (isPreviewHeader(name)) {
      throw new Error(`${PREVIEW_HEADER} is kaja's own: a call carrying it is not sent, and it cannot be set on a call.`);
    }
  }
}

// An MCP tool that ran and reported failure answers with an ordinary result carrying
// `isError`. The exchange succeeded, so nothing else marks the row; this does, the way
// a non-2xx marks a fetch: reported as a failure, handed back as the response.
function toolFailure(mcp: boolean, response: unknown): ToolFailure | undefined {
  if (!mcp) return undefined;
  const result = response as { isError?: unknown; content?: unknown } | null;
  if (!result || result.isError !== true) return undefined;
  const blocks = Array.isArray(result.content) ? (result.content as { type?: unknown; text?: unknown }[]) : [];
  const text = blocks.find((block) => block.type === "text" && typeof block.text === "string")?.text as string | undefined;
  return { message: text ?? "The tool reported failure.", code: TOOL_ERROR_CODE, body: response };
}

// callError turns a thrown error into what the console shows for the call.
//
// A failed call against an HTTP app is an HTTP failure. It reaches the client as a
// gRPC error only because that is how the app is invoked, and the frame it travelled
// in — the status code, the trailers carrying the real failure, the exchanged headers
// — is not part of what went wrong.
function callError(error: unknown): any {
  const meta = errorMeta(error);
  if (meta) {
    const failure = parseUpstream(meta[UPSTREAM_TRAILER])?.error;
    if (failure) return failure;
  }
  return serializeError(error);
}

function errorMeta(error: unknown): Record<string, unknown> | undefined {
  const meta = error && typeof error === "object" ? (error as { meta?: unknown }).meta : undefined;
  return meta && typeof meta === "object" ? (meta as Record<string, unknown>) : undefined;
}

function serializeError(error: any): any {
  if (!(error instanceof Error)) {
    return error;
  }
  const obj: any = { message: rpcErrorMessage(error) };
  for (const key of Object.keys(error)) {
    // Response metadata is not the error: what it carries is already routed to the
    // Headers view, and the rest is the transport talking about itself.
    if (key === "meta") continue;
    obj[key] = (error as any)[key];
  }
  return obj;
}
