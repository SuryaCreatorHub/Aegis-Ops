import {
  LlmAgent,
  InMemoryRunner,
  isFinalResponse,
  stringifyContent,
  getFunctionCalls,
  getFunctionResponses,
} from "@google/adk";
import crypto from "crypto";
import { READ_ONLY_TOOLS } from "./tools.js";
import {
  ALLOWED_TOOLS,
  classifyActionRisk,
  normalizeToolInput,
  validateToolInput,
} from "./security.js";
import { dbGetRecordByCode } from "./supabase.js";

const APP_NAME = "aegisops";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const PLANNER_TIMEOUT_MS = 25000;
const MAX_TOOL_CALLS = 3;
const MAX_RUNNER_EVENTS = 6;

const PLANNER_INSTRUCTION = `You are the AegisOps Finance & HR Operations Planner Agent.
Investigate fast using ONLY ONE read-only tool call when possible, then immediately output a compact JSON plan.

RULES:
1. If an invoice or reimbursement code (e.g. INV-101, INV-102, EMP-201) is mentioned, call 'check_budget_and_risk' ONCE (it already returns full record details, contact_email, amount, budget math, and risk tier). Do NOT also call 'lookup_record' for the same code. Call 'lookup_record' ONCE only when no budget check is needed (e.g., listing ALL records).
2. Immediately after receiving that single tool result, output the final compact JSON plan in the very next turn. Never repeat tool calls or write long essays.
3. You only have read-only tools. Write/email tools ('update_record_status', 'send_notification_email') must be returned inside "steps" for the Human-in-the-Loop Approval Gate.
4. Whenever the goal asks to approve, reject, flag, or update a record (e.g. EMP-201, INV-101, INV-102), "steps" MUST include 'update_record_status' with exact keys: { "record_code": "EMP-201", "new_status": "approved", "note": "concise note" }.
5. If the goal is missing a record code or unclear, set "needs_clarification": true and provide "clarification_question".
6. Exact tool_input schemas:
   - lookup_record: { "record_code": "INV-101" | "ALL" }
   - check_budget_and_risk: { "record_code": "INV-101", "budget_code": "BUD-301" }
   - update_record_status: { "record_code": "EMP-201", "new_status": "approved" | "rejected" | "pending" | "flagged", "note": "concise audit note" }
   - send_notification_email: { "recipient_email": "exact contact_email from tool output", "subject": "short subject", "body": "concise email body" }

OUTPUT ONLY RAW VALID JSON (no markdown fences, no extra text):
{
  "summary": "1-2 sentence plain-English summary with exact figures.",
  "needs_clarification": false,
  "clarification_question": "",
  "steps": [
    {
      "step_id": "step-1",
      "title": "Short step title",
      "description": "Concise step description",
      "tool_name": "lookup_record | check_budget_and_risk | update_record_status | send_notification_email",
      "tool_input": {},
      "ai_risk_note": "Brief risk note"
    }
  ]
}`;

function extractJsonFromText(rawText) {
  const cleaned = String(rawText || "").trim();
  if (!cleaned) {
    throw new Error("Agent returned an empty response.");
  }

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenceMatch ? fenceMatch[1] : cleaned).trim();

  const tryParse = (str) => {
    try {
      return JSON.parse(str);
    } catch {
      // Repair common LLM trailing commas before } or ]
      const repaired = str.replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(repaired);
    }
  };

  try {
    return tryParse(candidate);
  } catch {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return tryParse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Failed to parse JSON plan from ADK agent response.");
  }
}

function createPlannerAgent(modelName) {
  return new LlmAgent({
    name: "aegisops_planner_agent",
    model: modelName,
    description:
      "Fast read-only investigative planner for Finance and HR operations that builds verifiable HITL execution plans.",
    instruction: PLANNER_INSTRUCTION,
    tools: READ_ONLY_TOOLS,
    generateContentConfig: {
      temperature: 0.1,
      maxOutputTokens: 1024,
    },
  });
}

function toReadableAgentError(err) {
  const msg = String(err?.message || err || "Unknown ADK error");
  if (err?.status === 429 || /\b429\b|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)) {
    const e = new Error(
      "Gemini API rate limit / quota exceeded (429). Please wait a few seconds and try again, or switch GEMINI_MODEL in server/.env."
    );
    e.status = 429;
    return e;
  }
  if (err?.status === 504 || /timed out|timeout|aborted/i.test(msg)) {
    const e = new Error(
      "ADK planner timed out after 25s waiting for Gemini. Please retry or check your GEMINI_MODEL / network connection."
    );
    e.status = 504;
    return e;
  }
  return err instanceof Error ? err : new Error(msg);
}

async function runSingleTurnPlan({
  runner,
  userId,
  sessionId,
  goal,
  researchTrace,
  abortSignal,
}) {
  const pendingCalls = new Map();
  let finalText = "";
  let eventCount = 0;
  let toolCallCount = 0;

  for await (const event of runner.runAsync({
    userId,
    sessionId,
    newMessage: {
      role: "user",
      parts: [{ text: `Operator Goal: ${goal}` }],
    },
    runConfig: {
      maxLlmCalls: 4,
    },
    abortSignal,
  })) {
    eventCount += 1;

    const calls = getFunctionCalls(event);
    for (const call of calls) {
      toolCallCount += 1;
      console.log(
        `[ADK] tool called: ${call.name} args=${JSON.stringify(call.args || {})}`
      );
      const callKey = call.id || `${call.name}-${pendingCalls.size}`;
      pendingCalls.set(callKey, {
        tool_name: call.name,
        input: call.args || {},
        startedAt: Date.now(),
      });
    }

    const responses = getFunctionResponses(event);
    for (const resp of responses) {
      const callKey = resp.id;
      const pending =
        (callKey && pendingCalls.get(callKey)) ||
        Array.from(pendingCalls.values()).find((c) => c.tool_name === resp.name);

      if (callKey && pendingCalls.has(callKey)) {
        pendingCalls.delete(callKey);
      }

      const durationMs = pending ? Date.now() - pending.startedAt : 0;
      console.log(`[ADK] tool finished: ${resp.name} in ${durationMs}ms`);

      researchTrace.push({
        id: crypto.randomUUID(),
        phase: "adk_research",
        tool_name: resp.name,
        input: pending?.input || {},
        output: resp.response,
        duration_ms: durationMs,
        status: "done",
        timestamp: new Date().toISOString(),
      });
    }

    if (isFinalResponse(event)) {
      const content = stringifyContent(event);
      if (content) {
        finalText = content;
      }
    }

    if (toolCallCount > MAX_TOOL_CALLS || eventCount >= MAX_RUNNER_EVENTS) {
      console.warn(
        `[ADK] hard runner limit reached (events=${eventCount}, toolCalls=${toolCallCount})`
      );
      break;
    }
  }

  return { finalText, eventCount, toolCallCount };
}

export async function runPlannerAgent({ goal, userEmail }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("your_gemini_api_key")) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please set a valid Gemini API key in server/.env."
    );
  }

  const modelName = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const startedAt = Date.now();
  console.log(
    `[ADK] starting planner with model=${modelName} goal="${String(goal).slice(0, 100)}"`
  );

  const agent = createPlannerAgent(modelName);
  const runner = new InMemoryRunner({
    agent,
    appName: APP_NAME,
  });

  const userId = userEmail || "operator@aegisops.ai";
  const sessionId = `plan-${crypto.randomUUID()}`;

  await runner.sessionService.createSession({
    appName: APP_NAME,
    userId,
    sessionId,
  });

  const researchTrace = [];
  const abortController = new AbortController();
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      abortController.abort();
      const err = new Error("ADK planner timed out after 25s");
      err.status = 504;
      reject(err);
    }, PLANNER_TIMEOUT_MS);
  });

  let runOutput;
  try {
    runOutput = await Promise.race([
      runSingleTurnPlan({
        runner,
        userId,
        sessionId,
        goal,
        researchTrace,
        abortSignal: abortController.signal,
      }),
      timeoutPromise,
    ]);
  } catch (err) {
    const readable = toReadableAgentError(err);
    console.error(`[ADK] error after ${Date.now() - startedAt}ms: ${readable.message}`);
    throw readable;
  } finally {
    clearTimeout(timeoutId);
  }

  const elapsedMs = Date.now() - startedAt;
  console.log(
    `[ADK] model finished in ${elapsedMs}ms (events=${runOutput.eventCount}, toolCalls=${runOutput.toolCallCount})`
  );

  const parsedPlan = extractJsonFromText(runOutput.finalText);
  const needsClarification = Boolean(parsedPlan?.needs_clarification);
  const rawSteps = Array.isArray(parsedPlan?.steps) ? parsedPlan.steps : [];

  const enforcedSteps = [];
  for (let i = 0; i < rawSteps.length; i++) {
    const step = rawSteps[i];
    if (!step || !ALLOWED_TOOLS.includes(step.tool_name)) {
      continue;
    }

    let validatedInput = normalizeToolInput(step.tool_name, step.tool_input || {});
    try {
      validatedInput = validateToolInput(step.tool_name, validatedInput);
    } catch (err) {
      console.warn(
        `[ADK] step '${step.tool_name}' input normalized with fallback:`,
        err.message
      );
    }

    let contextAmountInr = null;
    if (step.tool_name === "update_record_status" && validatedInput?.record_code) {
      const targetRecord = await dbGetRecordByCode(validatedInput.record_code);
      if (targetRecord) {
        contextAmountInr = Number(targetRecord.amount_inr || 0);
      }
    }

    const policy = classifyActionRisk(
      step.tool_name,
      validatedInput,
      contextAmountInr
    );

    enforcedSteps.push({
      step_id: step.step_id || `step-${i + 1}`,
      title: String(step.title || `Execute ${step.tool_name}`),
      description: String(step.description || ""),
      tool_name: step.tool_name,
      tool_input: validatedInput,
      ai_risk_note: String(step.ai_risk_note || ""),
      risk_level: policy.risk_level,
      requires_approval: policy.requires_approval,
      policy_reason: policy.policy_reason,
      status: "pending",
    });
  }

  // Safeguard: guarantee update_record_status when goal explicitly asks to approve/reject/flag a record
  if (!needsClarification) {
    const codeMatch = String(goal).match(/\b((?:INV|EMP|BUD)-\d+)\b/i);
    const intentMatch = String(goal).match(/\b(approve|reject|flag)\b/i);
    if (codeMatch && intentMatch) {
      const targetCode = codeMatch[1].toUpperCase();
      const verb = intentMatch[1].toLowerCase();
      const desiredStatus =
        verb === "approve"
          ? "approved"
          : verb === "reject"
          ? "rejected"
          : "flagged";

      const hasUpdateStep = enforcedSteps.some(
        (s) =>
          s.tool_name === "update_record_status" &&
          String(s.tool_input?.record_code || "").toUpperCase() === targetCode
      );

      if (!hasUpdateStep && targetCode !== "BUD-301") {
        const targetRecord = await dbGetRecordByCode(targetCode);
        if (targetRecord) {
          const fallbackInput = validateToolInput("update_record_status", {
            record_code: targetCode,
            new_status: desiredStatus,
            note: `Operator requested ${desiredStatus} for ${targetCode} after budget & policy verification.`,
          });
          const policy = classifyActionRisk(
            "update_record_status",
            fallbackInput,
            Number(targetRecord.amount_inr || 0)
          );
          enforcedSteps.unshift({
            step_id: `step-update-${targetCode.toLowerCase()}`,
            title: `${verb.charAt(0).toUpperCase() + verb.slice(1)} ${targetCode} in Company Records`,
            description: `Update ${targetCode} status to '${desiredStatus}' in company_records.`,
            tool_name: "update_record_status",
            tool_input: fallbackInput,
            ai_risk_note: policy.policy_reason,
            risk_level: policy.risk_level,
            requires_approval: policy.requires_approval,
            policy_reason: policy.policy_reason,
            status: "pending",
          });
        }
      }
    }
  }

  return {
    summary: String(parsedPlan?.summary || "Execution plan ready for review."),
    needs_clarification: needsClarification,
    clarification_question: needsClarification
      ? String(
          parsedPlan?.clarification_question ||
            "Please specify the exact record code (e.g. INV-101, INV-102, EMP-201) and desired action."
        )
      : "",
    research_trace: researchTrace,
    steps: needsClarification ? [] : enforcedSteps,
  };
}
