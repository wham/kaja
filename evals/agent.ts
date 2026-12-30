// Who is asked: Copilot CLI or Claude Code, each through its own SDK so that every model
// and tool call lands in the trace of the span it was asked from. Each SDK brings the CLI
// it was made for and uses the sign-in of the one on this machine.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as sdk from "@anthropic-ai/claude-agent-sdk";
import { CopilotClient, type PermissionHandler } from "@github/copilot-sdk";
import { wrapClaudeAgentSDK, wrapCopilotClient } from "braintrust";

export const agentNames = ["copilot", "claude"] as const;
export type AgentName = (typeof agentNames)[number];

// Opus 5.6, as each of them spells it.
const defaultModels: Record<AgentName, string> = { copilot: "claude-opus-5.6", claude: "claude-opus-5-6" };

export interface AgentOptions {
  // Opus 5.6 when empty.
  model?: string;
  // Where it works and the Kaja it is given. Without them it only answers, with no tools.
  work?: { cwd: string; mcp: { type: "http"; url: string; headers: Record<string, string> } };
  signal?: AbortSignal;
  // Told the model the agent says it runs as, possibly many times.
  onModel?: (model: string) => void;
}

export interface Turn {
  answer: string;
  // Round trips to the model.
  turns: number;
}

// One conversation: each ask continues the last.
export interface Agent {
  ask(prompt: string): Promise<Turn>;
  close(): Promise<void>;
}

export async function startAgent(name: AgentName, options: AgentOptions): Promise<Agent> {
  const withModel = { ...options, model: options.model || defaultModels[name] };
  return name === "copilot" ? startCopilot(withModel) : startClaude(withModel);
}

const { query } = wrapClaudeAgentSDK(sdk);

function startClaude({ model, work, signal, onModel }: AgentOptions): Agent {
  const abortController = new AbortController();
  signal?.addEventListener("abort", () => abortController.abort());
  let resume: string | undefined;
  return {
    async ask(prompt) {
      const options: sdk.Options = {
        // No user or local settings: the agent is a stranger's, not this machine's.
        settingSources: ["project"],
        model,
        abortController,
        resume,
        ...(work
          ? {
              cwd: work.cwd,
              mcpServers: { kaja: work.mcp },
              strictMcpConfig: true,
              allowedTools: ["mcp__kaja", "WebSearch", "WebFetch"],
              systemPrompt: { type: "preset", preset: "claude_code" },
            }
          : { tools: [] }),
      };
      let result: sdk.SDKResultMessage | undefined;
      for await (const message of query({ prompt, options })) {
        if (message.type === "system" && message.subtype === "init") {
          onModel?.(message.model);
        }
        if (message.type === "result") {
          result = message;
        }
      }
      if (result?.subtype !== "success") {
        throw new Error(`the agent gave no result: ${result?.subtype ?? "it was stopped"}`);
      }
      resume = result.session_id;
      return { answer: result.result, turns: result.num_turns };
    },
    async close() {},
  };
}

// What Claude is allowed above: Kaja and the web. What only reads isn't asked about. A
// "reject" is the person pressing Escape and ends the turn; this one the agent reads and goes on.
const allowed: PermissionHandler = (request) =>
  request.kind === "url" || (request.kind === "mcp" && (request.serverName === "kaja" || request.toolName === "web_search")) ? { kind: "approve-once" } : { kind: "user-not-available" };

// Copilot's own GitHub server is where its web search comes from. The rest of it is signed
// in as whoever runs the eval, which a case about the GitHub API can't have.
const githubTools = ["get_copilot_space", "get_file_contents", "list_copilot_spaces", "search_code", "search_users"].map((tool) => `github-mcp-server-${tool}`);

// Copilot's SDK has short deadlines of its own; the signal is the only one wanted here.
const forever = 2 ** 31 - 1;

async function startCopilot({ model, work, signal, onModel }: AgentOptions): Promise<Agent> {
  // A home of its own, so it has none of this machine's settings, servers or past sessions.
  const home = mkdtempSync(join(tmpdir(), "kaja-eval-copilot-"));
  const client = wrapCopilotClient(
    new CopilotClient({
      baseDirectory: home,
      workingDirectory: work?.cwd ?? home,
    }),
  );
  const close = async () => {
    await client.forceStop();
    rmSync(home, { recursive: true, force: true });
  };
  try {
    const session = await client.createSession({
      model,
      workingDirectory: work?.cwd ?? home,
      skipCustomInstructions: true,
      onPermissionRequest: allowed,
      ...(work ? { mcpServers: { kaja: { ...work.mcp, tools: ["*"], timeout: forever } }, excludedTools: githubTools } : { availableTools: [] }),
    });
    // Copilot leaves a server's instructions out unless told, and Claude Code doesn't.
    await session.rpc.options.update({ allowAllMcpServerInstructions: true });
    let turns = 0;
    session.on("assistant.turn_start", (event) => {
      if (!event.agentId) turns++;
    });
    session.on("assistant.message", (event) => {
      if (!event.agentId && event.data.model) onModel?.(event.data.model);
    });
    return {
      async ask(prompt) {
        signal?.throwIfAborted();
        const before = turns;
        const stopped = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("the agent gave no result: it was stopped")), { once: true }));
        const message = await Promise.race([session.sendAndWait({ prompt }, forever), stopped]);
        if (!message) {
          throw new Error("the agent gave no result");
        }
        return { answer: message.data.content, turns: turns - before };
      },
      async close() {
        // Or its span in the trace never ends.
        await session.disconnect().catch(() => {});
        await close();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
