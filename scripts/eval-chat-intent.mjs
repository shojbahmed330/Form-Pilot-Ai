// Offline/online benchmark for the staff chat AI intent router.
// Usage: node scripts/eval-chat-intent.mjs [--min-accuracy=0.85] [--limit=10]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const { buildChatIntentPrompt, parseChatIntentOutput } = await import(
  new URL("../apps/api/dist/chat/chat-intent.js", import.meta.url)
);
const { loadOpenRouterProvider } = await import(
  new URL("../apps/api/dist/ai/openrouter-provider.js", import.meta.url)
);

function loadEnvFile(path) {
  const out = {};
  try {
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (match) out[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  } catch {
    // Missing env file is allowed if env vars are already exported.
  }
  return out;
}

const args = new Map(
  process.argv
    .slice(2)
    .filter((item) => item.startsWith("--"))
    .map((item) => {
      const [key, ...rest] = item.slice(2).split("=");
      return [key, rest.join("=") || "true"];
    }),
);
const minAccuracy = Number(args.get("min-accuracy") ?? "0.85");
const limit = args.get("limit") === undefined ? undefined : Number(args.get("limit"));

const env = { ...loadEnvFile(join(repoRoot, ".env.local")), ...process.env };
const provider = loadOpenRouterProvider(env);
if (provider === undefined || !provider.config.enabled) {
  console.error(
    "OpenRouter provider is not enabled/configured (OPENROUTER_API_KEY / AI_PROVIDER_ENABLED).",
  );
  process.exit(1);
}

const cases = JSON.parse(
  readFileSync(join(repoRoot, "apps/api/src/chat/eval/chat-intent-cases.json"), "utf8"),
);
const selected = Number.isFinite(limit) && limit > 0 ? cases.slice(0, limit) : cases;
const MUTATING_INTENTS = new Set([
  "update_security",
  "update_org",
  "create_shop",
  "invite_staff",
  "change_role",
  "remove_staff",
  "create_workspace",
  "apply",
  "approve",
  "site_approve",
  "site_request",
  "disconnect",
  "cancel_otp",
]);

function fieldMatches(actual, expected) {
  if (typeof expected === "number" || typeof expected === "boolean") {
    return actual === expected;
  }
  if (typeof expected === "string") {
    if (typeof actual !== "string") return false;
    return actual.trim().toLowerCase().includes(expected.trim().toLowerCase());
  }
  return actual === expected;
}

const results = [];
let passed = 0;
const startedAt = Date.now();
for (const testCase of selected) {
  const prompt = buildChatIntentPrompt({
    staffRole: "owner",
    organizationName: "Unique",
    organizationSlug: "unique",
    history: testCase.history ?? [],
    message: testCase.message,
  });
  const start = Date.now();
  let result = null;
  let failure = null;
  try {
    const invoked = await provider.invoke({ operation: "suggest_requirements", prompt });
    result = parseChatIntentOutput(invoked.output);
    if (result === null) {
      failure = "unparseable output";
    } else {
      const clarifyExpected = testCase.clarify === true;
      if (clarifyExpected) {
        const clarifyOk =
          result.intent === "unknown" ||
          result.confidence < 0.55 ||
          (!MUTATING_INTENTS.has(result.intent) &&
            (typeof result.parsed.reply === "string" ||
              typeof result.parsed.clarification === "string"));
        if (!clarifyOk)
          failure = `expected clarification, got ${result.intent} (confidence ${result.confidence})`;
      } else if (result.intent !== testCase.expectedIntent) {
        failure = `expected ${testCase.expectedIntent}, got ${result.intent}`;
      } else {
        for (const [key, expected] of Object.entries(testCase.fields ?? {})) {
          const actual = result.parsed[key];
          if (!fieldMatches(actual, expected)) {
            failure = `field ${key}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
            break;
          }
        }
      }
    }
  } catch (error) {
    failure = `provider error: ${error instanceof Error ? error.message : String(error)}`;
  }
  const durationMs = Date.now() - start;
  const ok = failure === null;
  if (ok) passed += 1;
  results.push({
    id: testCase.id,
    ok,
    expectedIntent: testCase.expectedIntent,
    intent: result?.intent ?? null,
    confidence: result?.confidence ?? null,
    durationMs,
    ...(failure === null ? {} : { failure }),
  });
  console.log(
    `${ok ? "PASS" : "FAIL"} | ${testCase.id} | intent=${result?.intent ?? "-"} conf=${result?.confidence ?? "-"} ${durationMs}ms${failure === null ? "" : ` | ${failure}`}`,
  );
}

const accuracy = selected.length === 0 ? 0 : passed / selected.length;
const summary = {
  model: provider.config.model,
  promptVersion: provider.config.promptVersion,
  total: selected.length,
  passed,
  failed: selected.length - passed,
  accuracy,
  avgLatencyMs:
    results.reduce((sum, item) => sum + item.durationMs, 0) / Math.max(1, results.length),
  totalDurationMs: Date.now() - startedAt,
  minAccuracy,
  results,
};
const reportPath = env.FORMPILOT_EVAL_REPORT || join(repoRoot, "chat-intent-eval-report.json");
writeFileSync(reportPath, JSON.stringify(summary, null, 2));
console.log(
  `\nSUMMARY accuracy=${(accuracy * 100).toFixed(1)}% (${passed}/${selected.length}) avg=${Math.round(summary.avgLatencyMs)}ms model=${summary.model} report=${reportPath}`,
);
if (accuracy < minAccuracy) {
  console.error(
    `Accuracy ${(accuracy * 100).toFixed(1)}% is below threshold ${(minAccuracy * 100).toFixed(1)}%`,
  );
  process.exitCode = 1;
}
