import "dotenv/config";
import express from "express";
import cors from "cors";
import crypto from "crypto";
import authRouter, { requireAuth } from "./auth.js";
import {
  dbGetAuditLogById,
  dbGetAuditLogs,
  dbGetRecordByCode,
  dbGetRecords,
  dbInsertAuditLog,
  dbMarkAuditLogUndone,
  dbResetDemoRecords,
  dbUpdateRecordByCode,
  isUsingFallbackDb,
} from "./supabase.js";
import {
  classifyActionRisk,
  executeStepSchema,
  planRequestSchema,
  scanPromptForInjection,
  stopRunSchema,
  validateToolInput,
} from "./security.js";
import { executeValidatedTool } from "./tools.js";
import { runPlannerAgent } from "./agent.js";

const app = express();
const PORT = Number(process.env.PORT || 3000);

const allowedOrigins = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

if (process.env.FRONTEND_URL) {
  process.env.FRONTEND_URL.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .forEach((origin) => allowedOrigins.add(origin));
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      // Allow Vercel preview URLs cleanly if FRONTEND_URL is set or wildcarded
      if (origin.endsWith(".vercel.app")) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "AegisOps Backend",
    model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    storage: isUsingFallbackDb() ? "in_memory_fallback" : "supabase_postgres",
  });
});

app.use("/api/auth", authRouter);

app.get("/api/records", requireAuth, async (_req, res) => {
  try {
    const records = await dbGetRecords();
    res.json({ records, storage: isUsingFallbackDb() ? "in_memory_fallback" : "supabase" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/records/reset", requireAuth, async (req, res) => {
  try {
    const records = await dbResetDemoRecords();
    await dbInsertAuditLog({
      run_id: `reset-${crypto.randomUUID()}`,
      user_email: req.user?.email,
      action_type: "DEMO_DATA_RESET",
      tool_name: null,
      risk_level: "LOW",
      status: "done",
      goal: "Reset demo company_records to initial state",
      input_payload: null,
      output_payload: { count: records.length },
    });
    res.json({ ok: true, records });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/audit-logs", requireAuth, async (req, res) => {
  try {
    const risk_level = req.query.risk_level ? String(req.query.risk_level).toUpperCase() : undefined;
    const status = req.query.status ? String(req.query.status).toLowerCase() : undefined;
    const logs = await dbGetAuditLogs({ risk_level, status, limit: 150 });
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/agent/plan", requireAuth, async (req, res) => {
  try {
    const parsed = planRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid goal input",
      });
    }

    const { goal } = parsed.data;
    const run_id = `run-${crypto.randomUUID().slice(0, 8)}`;

    // 1. Prompt Injection & Unsafe Command Firewall
    const scan = scanPromptForInjection(goal);
    if (!scan.safe) {
      await dbInsertAuditLog({
        run_id,
        user_email: req.user?.email,
        action_type: "BLOCKED_INJECTION",
        tool_name: "security_firewall",
        risk_level: "HIGH",
        status: "blocked",
        goal,
        input_payload: { goal },
        output_payload: {
          matchedRule: scan.matchedRule,
          reason: scan.reason,
        },
      });

      return res.status(200).json({
        blocked: true,
        run_id,
        security_alert: {
          matchedRule: scan.matchedRule,
          reason: scan.reason,
        },
      });
    }

    // 2. Run Google ADK Planner Agent (read-only tools only)
    const planResult = await runPlannerAgent({
      goal,
      userEmail: req.user?.email,
    });

    // 3. Log generated plan + research trace
    await dbInsertAuditLog({
      run_id,
      user_email: req.user?.email,
      action_type: planResult.needs_clarification
        ? "PLAN_NEEDS_CLARIFICATION"
        : "AGENT_PLAN_CREATED",
      tool_name: "aegisops_planner_agent",
      risk_level: "LOW",
      status: "done",
      goal,
      input_payload: { goal },
      output_payload: {
        summary: planResult.summary,
        needs_clarification: planResult.needs_clarification,
        clarification_question: planResult.clarification_question,
        research_calls: planResult.research_trace.length,
        planned_steps: planResult.steps.map((s) => ({
          step_id: s.step_id,
          tool_name: s.tool_name,
          risk_level: s.risk_level,
          requires_approval: s.requires_approval,
        })),
      },
    });

    return res.json({
      blocked: false,
      run_id,
      goal,
      ...planResult,
    });
  } catch (err) {
    const statusCode =
      err?.status === 429 || err?.status === 504 ? err.status : 500;
    return res.status(statusCode).json({
      error: err.message || "Failed to generate execution plan",
    });
  }
});

app.post("/api/agent/execute-step", requireAuth, async (req, res) => {
  try {
    const parsed = executeStepSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid step execution payload",
      });
    }

    const { run_id, goal, step, decision } = parsed.data;
    const validatedInput = validateToolInput(step.tool_name, step.tool_input);

    let contextAmountInr = null;
    if (step.tool_name === "update_record_status" && validatedInput.record_code) {
      const targetRecord = await dbGetRecordByCode(validatedInput.record_code);
      if (targetRecord) {
        contextAmountInr = Number(targetRecord.amount_inr || 0);
      }
    }

    // Re-evaluate deterministic server-side risk policy (never trust client risk flags)
    const policy = classifyActionRisk(
      step.tool_name,
      validatedInput,
      contextAmountInr
    );

    if (decision === "rejected") {
      const auditRow = await dbInsertAuditLog({
        run_id,
        user_email: req.user?.email,
        action_type: "HUMAN_REJECTED_STEP",
        tool_name: step.tool_name,
        risk_level: policy.risk_level,
        status: "rejected",
        goal,
        input_payload: validatedInput,
        output_payload: { message: "Operator rejected this step at the approval gate." },
      });

      return res.json({
        status: "rejected",
        audit_log_id: auditRow.id,
        risk_level: policy.risk_level,
        trace_entry: {
          id: crypto.randomUUID(),
          phase: "human_gate",
          tool_name: step.tool_name,
          input: validatedInput,
          output: { rejected: true, reason: "Rejected by human operator" },
          risk_level: policy.risk_level,
          status: "rejected",
          timestamp: new Date().toISOString(),
        },
      });
    }

    if (policy.requires_approval && decision !== "approved") {
      return res.status(403).json({
        error: `Explicit human approval required for ${policy.risk_level} risk tool '${step.tool_name}'.`,
        risk_level: policy.risk_level,
      });
    }

    const startedAt = Date.now();
    const result = await executeValidatedTool(step.tool_name, validatedInput);
    const duration_ms = result?.duration_ms ?? Date.now() - startedAt;

    const previous_state =
      step.tool_name === "update_record_status" ? result?.previous_state || null : null;

    const auditRow = await dbInsertAuditLog({
      run_id,
      user_email: req.user?.email,
      action_type:
        decision === "approved" ? "APPROVED_TOOL_EXECUTED" : "AUTO_TOOL_EXECUTED",
      tool_name: step.tool_name,
      risk_level: policy.risk_level,
      status: "done",
      goal,
      input_payload: validatedInput,
      output_payload: result,
      previous_state,
      duration_ms,
    });

    return res.json({
      status: "done",
      audit_log_id: auditRow.id,
      risk_level: policy.risk_level,
      reversible: Boolean(previous_state),
      result,
      trace_entry: {
        id: crypto.randomUUID(),
        phase: decision === "approved" ? "approved_execution" : "auto_execution",
        tool_name: step.tool_name,
        input: validatedInput,
        output: result,
        risk_level: policy.risk_level,
        duration_ms,
        status: "done",
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message || "Step execution failed",
    });
  }
});

app.post("/api/agent/stop", requireAuth, async (req, res) => {
  try {
    const parsed = stopRunSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid stop request" });
    }
    const { run_id, goal, reason } = parsed.data;

    const log = await dbInsertAuditLog({
      run_id,
      user_email: req.user?.email,
      action_type: "STOPPED_BY_USER",
      tool_name: "emergency_stop",
      risk_level: "HIGH",
      status: "stopped",
      goal,
      input_payload: { reason },
      output_payload: { halted: true, reason },
    });

    return res.json({
      stopped: true,
      audit_log_id: log.id,
      message: "Agent execution halted immediately by operator.",
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post("/api/agent/undo/:auditLogId", requireAuth, async (req, res) => {
  try {
    const { auditLogId } = req.params;
    const log = await dbGetAuditLogById(auditLogId);

    if (!log) {
      return res.status(404).json({ error: "Audit log entry not found." });
    }
    if (!log.previous_state) {
      return res.status(400).json({
        error: "This action does not have a reversible database snapshot.",
      });
    }
    if (log.undone) {
      return res.status(400).json({
        error: "This action has already been undone.",
      });
    }

    const prev = log.previous_state;
    const restoredRecord = await dbUpdateRecordByCode(prev.record_code, {
      status: prev.status,
      notes: prev.notes,
      amount_inr: prev.amount_inr,
      title: prev.title,
      vendor_or_employee: prev.vendor_or_employee,
      contact_email: prev.contact_email,
      department: prev.department,
    });

    await dbMarkAuditLogUndone(auditLogId);

    const undoLog = await dbInsertAuditLog({
      run_id: log.run_id,
      user_email: req.user?.email,
      action_type: "UNDO_EXECUTED",
      tool_name: log.tool_name,
      risk_level: "MEDIUM",
      status: "undone",
      goal: `Undo action on ${prev.record_code} from audit log ${auditLogId}`,
      input_payload: { reverted_audit_log_id: auditLogId, restored_to: prev },
      output_payload: { restored_record: restoredRecord },
    });

    return res.json({
      ok: true,
      restored_record: restoredRecord,
      undo_audit_log_id: undoLog.id,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Undo failed" });
  }
});

app.listen(PORT, () => {
  console.log(
    `AegisOps Backend listening on http://localhost:${PORT} (storage: ${
      isUsingFallbackDb() ? "in-memory fallback" : "Supabase PostgreSQL"
    })`
  );
});
