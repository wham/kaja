import type { Call, CallOptions, Input, Stream } from "kaja";

export interface Req {
    q: string;
}

export interface Resp {
    r: string;
}

export declare const MySvc: {
    ServerStream(input: Input<Req>, options?: CallOptions): Stream<Resp>;
};
