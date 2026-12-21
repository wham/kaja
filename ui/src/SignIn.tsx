import { Check, CircleX, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "./components/button";
import { IconButton } from "./components/icon-button";
import { Spinner } from "./components/spinner";
import { copyText } from "./clipboard";
import { cn } from "./cn";
import { rpcErrorMessage } from "./rpcMessage";
import { emitWailsEvent, isIOSApp, isWailsEnvironment, onWailsEvent, openInBrowser } from "./wails";

export interface SignInProblem {
  message: string;
  detail: string;
}

// SignInState is the one slot a sign-in card carries: the button, the browser it is
// waiting on, and the way it can fail. A sign-in that worked is not a state of its
// own; the form says that from what it reads next. The code is what a server kaja
// cannot be sent back from asks the person to type over there, so waiting on one is
// waiting with something to say.
export type SignInState =
  { status: "idle" } | { status: "waiting"; userCode: string; url: string; cancel: () => void } | { status: "problem"; problem: SignInProblem };

interface SignInResponse {
  authorizationUrl: string;
  userCode: string;
  authorized: boolean;
  problem?: SignInProblem;
}

// followSignIn reads a sign-in's stream to its end: the first message is the page to
// open, and the last one arrives once the person has finished there. It reports
// whether the sign-in happened. Cancelling ends the call, which is what lets the
// server stop listening for an answer nobody is going to give.
export async function followSignIn(
  start: (signal: AbortSignal) => { responses: AsyncIterable<SignInResponse>; trailers: PromiseLike<unknown> },
  setState: (state: SignInState) => void,
): Promise<boolean> {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  const call = start(abort.signal);
  setState({ status: "waiting", userCode: "", url: "", cancel });
  const failed = (problem: SignInProblem) => {
    setState({ status: "problem", problem });
    return false;
  };
  try {
    for await (const response of call.responses) {
      if (response.authorizationUrl) {
        openSignInPage(response.authorizationUrl);
        setState({ status: "waiting", userCode: response.userCode, url: response.authorizationUrl, cancel });
        continue;
      }
      if (response.problem) return failed(response.problem);
      if (response.authorized) {
        // A browser keeps the sign-in from the trailer, which the read that follows
        // has to carry.
        await Promise.resolve(call.trailers).catch(() => undefined);
        setState({ status: "idle" });
        return true;
      }
    }
    if (isIOSApp() && !abort.signal.aborted) return readOnceTheSheetCloses(setState);
    setState({ status: "idle" });
    return false;
  } catch (error) {
    if (abort.signal.aborted) {
      setState({ status: "idle" });
      return false;
    }
    if (isIOSApp()) return readOnceTheSheetCloses(setState);
    return failed({ message: "The sign-in failed.", detail: rpcErrorMessage(error) });
  } finally {
    // On a phone the page is a sheet over Kaja, which only the window knows to close.
    if (isWailsEnvironment()) emitWailsEvent("signin:settled");
  }
}

// iOS drops the window's request while the sign-in sheet covers it, and the
// person may still be signing in there; kaja goes on listening for the redirect,
// so what came of it is read once the sheet is gone.
async function readOnceTheSheetCloses(setState: (state: SignInState) => void): Promise<boolean> {
  await new Promise<void>((resolve) => {
    const off = onWailsEvent("signin:closed", () => {
      off();
      resolve();
    });
    emitWailsEvent("signin:ask");
  });
  setState({ status: "idle" });
  return true;
}

function openSignInPage(url: string) {
  // The desktop's window is not a browser, and a page it navigated away from would
  // be the app gone.
  if (isWailsEnvironment()) openInBrowser(url);
  else window.open(url, "_blank", "noopener");
}

// The code the person carries to the page that was opened. It is shown in full and
// copyable, being a value that has to be typed somewhere else in the next minute.
function UserCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void copyText(code).then((landed) => {
      if (landed) setCopied(true);
    });
  };
  return (
    <div className="flex items-center gap-1 pl-6">
      <span className="font-mono text-sm tracking-[0.18em] text-foreground">{code}</span>
      <IconButton
        size="xs"
        variant="ghost"
        tooltip="native"
        icon={Copy}
        aria-label={copied ? "Copied the code" : "Copy the code"}
        className={cn("h-5 w-5 [&_svg]:size-3", copied && "text-foreground")}
        onClick={copy}
      />
    </div>
  );
}

interface SignInStatusProps {
  state: SignInState;
  signedIn: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  // Present where something typed over Kaja's own registration could be given back.
  onBundled?: () => void;
}

// A detail is often a Go error, which is lowercase by convention and reads as a broken
// sentence under a capitalised one.
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function SignedInPill() {
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 py-px pl-1.5 pr-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
      <Check size={12} strokeWidth={2.5} />
      Signed in
    </span>
  );
}

// One slot, like the source field's: the button, the browser it is waiting on, and
// the way it can fail.
export function SignInStatus({ state, signedIn, onSignIn, onSignOut, onBundled }: SignInStatusProps) {
  if (state.status === "waiting") {
    return (
      <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Spinner />
          <span>{state.userCode ? "Enter this code in the browser to finish signing in." : "Waiting for the browser. Finish signing in there."}</span>
        </div>
        {state.userCode && <UserCode code={state.userCode} />}
        <div className="flex items-center gap-1 pl-6">
          {state.url && (
            <Button variant="outline" size="sm" onClick={() => openSignInPage(state.url)}>
              Open the page again
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={state.cancel}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {signedIn && (
          <Button variant="outline" size="sm" onClick={onSignOut}>
            Sign out
          </Button>
        )}
        <Button variant={signedIn ? "ghost" : "default"} size="sm" onClick={onSignIn}>
          {signedIn ? "Sign in again" : state.status === "problem" ? "Try again" : "Sign in…"}
        </Button>
        {onBundled && (
          <Button variant="ghost" size="sm" onClick={onBundled}>
            Back to Kaja's
          </Button>
        )}
      </div>
      {state.status === "problem" && (
        <div className="flex items-start gap-2 text-xs text-destructive">
          <CircleX className="mt-px size-3.5 shrink-0" />
          <span className="min-w-0">
            {state.problem.message}
            {state.problem.detail && <span className="block break-words text-muted-foreground">{sentence(state.problem.detail)}</span>}
          </span>
        </div>
      )}
    </div>
  );
}
