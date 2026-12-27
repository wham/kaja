// The agent is Claude Code, through the Agent SDK so that every model and tool call
// lands in the trace of the span it was asked from.
import * as sdk from "@anthropic-ai/claude-agent-sdk";
import { wrapClaudeAgentSDK } from "braintrust";

const { query } = wrapClaudeAgentSDK(sdk);

// One turn: the prompt in, the agent's last word out.
export async function ask(prompt: string, options: sdk.Options): Promise<sdk.SDKResultSuccess> {
  let result: sdk.SDKResultMessage | undefined;
  // No user or local settings: the agent is a stranger's, not this machine's.
  for await (const message of query({ prompt, options: { settingSources: ["project"], ...options } })) {
    if (message.type === "result") {
      result = message;
    }
  }
  if (result?.subtype !== "success") {
    throw new Error(`the agent gave no result: ${result?.subtype ?? "it was stopped"}`);
  }
  return result;
}
