// oxlint-disable sparky/namespace-node-imports, sparky/no-global-process-runtime -- This sidecar is plain Node with no Effect runtime.
// The model runner owns its credentials. No credential is read during discovery.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

const catalog = [
  ["connected", "Connected Codex", null, "codex/default"],
  ["openai", "OpenAI", "OPENAI_API_KEY", "gpt-4o"],
  ["cerebras", "Cerebras", "CEREBRAS_API_KEY", "gpt-oss-120b"],
  ["groq", "Groq", "GROQ_API_KEY", "llama-3.3-70b-versatile"],
  ["xai", "Grok (xAI)", "XAI_API_KEY", "grok-4"],
  ["anthropic", "Anthropic", "ANTHROPIC_API_KEY", "claude-sonnet-4-5"],
  ["gemini", "Gemini", "GEMINI_API_KEY", "gemini-2.5-pro"],
  ["fireworks", "Fireworks", "FIREWORKS_API_KEY", "accounts/fireworks/models/gpt-oss-120b"],
  ["ollama-cloud", "Ollama Cloud", "OLLAMA_API_KEY", "gpt-oss:120b"],
  ["ollama", "Ollama (local)", null, "llama3.2"],
];
const binary = fileURLToPath(
  new URL(process.platform === "win32" ? "./sparky-agent.exe" : "./sparky-agent", import.meta.url),
);
const available = catalog.map(([route, label, _key, model]) => ({
  modelId: route + "/" + model,
  name: label + " · " + model,
}));
const sessions = new Map(),
  questions = new Map(),
  inference = new Map();
const emit = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
const notify = (s, update) =>
  emit({ method: "session/update", params: { sessionId: s.id, update } });
const packet = (child, msg) => {
  if (child?.stdin.writable) child.stdin.write(JSON.stringify(msg) + "\n");
};
function parseModel(id) {
  if (typeof id !== "string" || id.length > 256 || /[\x00-\x1f]/.test(id))
    throw Error("Invalid model");
  const n = id.indexOf("/"),
    route = catalog.find((row) => row[0] === id.slice(0, n));
  if (!route || n <= 0 || !id.slice(n + 1).trim())
    throw Error("Choose a model with a supported provider prefix.");
  return { route, model: id.slice(n + 1) };
}
function settle(s, error, result) {
  const p = s.turn;
  s.turn = null;
  if (p) {
    clearTimeout(p.timer);
    if (error) p.reject(error);
    else p.resolve(result);
  }
}
function terminate(s) {
  const child = s.child;
  s.child = null;
  for (const [qid, q] of questions) {
    if (q.s === s) {
      questions.delete(qid);
      packet(child, { type: "approval.respond", requestId: q.requestId, decision: "deny" });
    }
  }
  for (const [id, entry] of inference) if (entry.s === s) inference.delete(id);
  if (child?.pid) {
    try {
      if (process.platform === "win32") child.kill();
      else process.kill(-child.pid, "SIGKILL");
    } catch {}
  }
}
function cancel(s) {
  terminate(s);
  settle(s, null, { stopReason: "cancelled" });
}
function safeEnv(key) {
  const env = { SPARKY_ACP_CHILD: "1" };
  for (const name of [
    "HOME",
    "USERPROFILE",
    "SystemRoot",
    "PATH",
    "LANG",
    "LC_ALL",
    "TEMP",
    "TMP",
    "TMPDIR",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    key,
  ].filter(Boolean))
    if (process.env[name] !== undefined) env[name] = process.env[name];
  return env;
}
function launch(s) {
  const {
    route: [provider, label, key],
    model,
  } = parseModel(s.model);
  if (key && !process.env[key]?.trim())
    throw Error(
      label +
        " is not connected. Configure " +
        key +
        " on the Sparky provider or use a secret reference.",
    );
  if (!fs.existsSync(binary)) throw Error("The bundled Sparky agent executable is missing.");
  const child = spawn(
    binary,
    [
      "--cwd",
      s.cwd,
      "--provider",
      provider,
      "--model",
      model,
      "--json-stream",
      "--persistent-json-stream",
      "--runtime-mode",
      "approval-required",
      ...(s.nativeId ? ["--session", s.nativeId] : []),
    ],
    {
      env: safeEnv(key),
      cwd: s.cwd,
      stdio: ["pipe", "pipe", "ignore"],
      detached: process.platform !== "win32",
      windowsHide: true,
    },
  );
  s.child = child;
  const failed = () => {
    if (s.child !== child) return;
    terminate(s);
    settle(s, Error("The Sparky agent stopped. Check this provider connection and model."));
  };
  child.once("error", failed);
  child.once("close", failed);
  child.stdin.on("error", failed);
  const lines = readline.createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    if (s.child !== child) return;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return failed();
    }
    if (m.type === "session" && typeof m.sessionId === "string") {
      s.nativeId = m.sessionId;
      return;
    }
    if (!s.turn) return;
    if (m.type === "inference.request") {
      if (provider !== "connected" || [...inference.values()].some((x) => x.s === s))
        return failed();
      const id = randomUUID();
      inference.set(id, { s, child, requestId: m.requestId });
      const prompt =
        "You are the decision engine for Sparky. Use the supplied conversation and tool descriptions. Return assistant text and tool calls. Each arguments string must encode a JSON object. Do not execute tools yourself.\n" +
        JSON.stringify({ messages: m.messages, tools: m.tools });
      emit({ id, method: "_sparky/inference", params: { sessionId: s.id, prompt } });
      return;
    }
    if (m.type === "delta" && typeof m.delta === "string") {
      s.turn.streamed = true;
      notify(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: m.delta } });
    }
    if (m.type === "tool.started" || m.type === "tool.completed") {
      notify(s, {
        sessionUpdate: m.type === "tool.started" ? "tool_call" : "tool_call_update",
        toolCallId: String(m.toolCallId),
        title: String(m.toolName),
        status: m.type === "tool.started" ? "in_progress" : m.isError ? "failed" : "completed",
      });
    }
    if (m.type === "approval.requested") {
      const id = randomUUID();
      questions.set(id, { s, child, requestId: m.requestId });
      emit({
        id,
        method: "session/request_permission",
        params: {
          sessionId: s.id,
          toolCall: {
            toolCallId: String(m.toolCallId),
            title: String(m.toolName),
            status: "pending",
            rawInput: m.arguments,
          },
          options: [
            { optionId: "allow", kind: "allow_once", name: "Allow once" },
            { optionId: "deny", kind: "reject_once", name: "Deny" },
          ],
        },
      });
    }
    if (m.type === "result") {
      if (!s.turn.streamed && typeof m.response === "string" && m.response)
        notify(s, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: m.response },
        });
      settle(s, null, { stopReason: "end_turn" });
    }
    if (m.type === "error") failed();
  });
  return child;
}
async function request(m) {
  const p = m.params ?? {};
  if (m.method === "initialize")
    return {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: false,
        promptCapabilities: { embeddedContext: false, image: false, audio: false },
      },
      authMethods: [],
      agentInfo: { name: "sparky-agent", version: "1.0.0" },
    };
  if (m.method === "session/new") {
    if (typeof p.cwd !== "string" || !path.isAbsolute(p.cwd) || !fs.statSync(p.cwd).isDirectory())
      throw Error("A project directory is required.");
    if (sessions.size >= 128) throw Error("Too many open sessions");
    const s = {
      id: randomUUID(),
      cwd: fs.realpathSync(p.cwd),
      model: available[0].modelId,
      mode: "build",
      child: null,
      turn: null,
      nativeId: null,
    };
    sessions.set(s.id, s);
    return {
      sessionId: s.id,
      modes: {
        currentModeId: s.mode,
        availableModes: [
          { id: "build", name: "Build", description: "Request approval before changes." },
          { id: "plan", name: "Plan", description: "Read-only planning." },
        ],
      },
      models: { availableModels: available, currentModelId: s.model },
    };
  }
  const s = sessions.get(p.sessionId);
  if (!s) throw Error("Unknown Sparky session.");
  if (m.method === "session/set_mode") {
    if (s.turn || !["build", "plan"].includes(p.modeId))
      throw Error("Unavailable interaction mode.");
    s.mode = p.modeId;
    return {};
  }
  if (m.method === "session/set_model") {
    if (s.turn) throw Error("Cannot change models during a turn.");
    parseModel(p.modelId);
    if (s.model !== p.modelId) {
      terminate(s);
      s.model = p.modelId;
    }
    return {};
  }
  if (m.method === "session/close") {
    cancel(s);
    sessions.delete(s.id);
    return {};
  }
  if (m.method === "session/prompt") {
    if (s.turn) throw Error("This session is already running.");
    if (!Array.isArray(p.prompt) || p.prompt.some((x) => x.type !== "text"))
      throw Error("This version accepts text prompts only.");
    const prompt = p.prompt.map((x) => x.text).join("\n");
    if (!prompt.trim() || prompt.length > 1_000_000) throw Error("Empty or oversized prompt.");
    const child = s.child ?? launch(s);
    return new Promise((resolve, reject) => {
      s.turn = {
        resolve,
        reject,
        streamed: false,
        timer: setTimeout(() => {
          terminate(s);
          settle(s, Error("Sparky turn timed out."));
        }, 600000),
      };
      packet(child, { prompt, runtimeMode: "approval-required", interactionMode: s.mode });
    });
  }
  throw Error("Unsupported ACP method");
}
if (process.argv.includes("--version")) {
  console.log("sparky-agent-acp 1.0.0");
} else {
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (!m || typeof m !== "object") return;
    if (!m.method) {
      const job = inference.get(m.id);
      if (job) {
        inference.delete(m.id);
        if (job.s.child === job.child)
          packet(job.child, {
            type: "inference.reply",
            requestId: job.requestId,
            ok: !m.error,
            answer: m.result,
          });
        return;
      }
      const q = questions.get(m.id);
      questions.delete(m.id);
      if (q && q.s.child === q.child) {
        const ok =
          m.result?.outcome?.outcome === "selected" && m.result.outcome.optionId === "allow";
        packet(q.child, {
          type: "approval.respond",
          requestId: q.requestId,
          decision: ok ? "accept" : "deny",
        });
      }
      return;
    }
    if (m.id == null) {
      if (m.method === "session/cancel") {
        const s = sessions.get(m.params?.sessionId);
        if (s) cancel(s);
      }
      return;
    }
    request(m).then(
      (result) => emit({ id: m.id, result }),
      (e) => emit({ id: m.id, error: { code: -32603, message: e.message } }),
    );
  });
  input.on("close", () => {
    for (const s of sessions.values()) cancel(s);
  });
  process.once("SIGTERM", () => {
    for (const s of sessions.values()) cancel(s);
    process.exit(0);
  });
}
