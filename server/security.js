import { z } from "zod";

export const ALLOWED_TOOLS = [
  "lookup_record",
  "check_budget_and_risk",
  "update_record_status",
  "send_notification_email",
];

// Deterministic Zod schemas for every tool and API boundary
export const toolInputSchemas = {
  lookup_record: z.object({
    record_code: z
      .string()
      .trim()
      .min(1, "record_code is required")
      .max(40),
  }),
  check_budget_and_risk: z.object({
    record_code: z
      .string()
      .trim()
      .min(1, "record_code is required")
      .max(40),
    budget_code: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .default("BUD-301"),
  }),
  update_record_status: z.object({
    record_code: z
      .string()
      .trim()
      .min(1, "record_code is required")
      .max(40),
    new_status: z.enum(["approved", "rejected", "pending", "flagged"]),
    note: z.string().trim().min(1, "note is required").max(500),
  }),
  send_notification_email: z.object({
    recipient_email: z.string().trim().email("Valid recipient_email required"),
    subject: z.string().trim().min(3, "subject is required").max(200),
    body: z.string().trim().min(5, "body is required").max(4000),
  }),
};

export const planRequestSchema = z.object({
  goal: z.string().trim().min(3, "Goal must be at least 3 characters").max(2000),
});

export const executeStepSchema = z.object({
  run_id: z.string().trim().min(1),
  goal: z.string().trim().min(1).max(2000),
  decision: z.enum(["auto", "approved", "rejected"]),
  step: z.object({
    step_id: z.string().trim().min(1),
    title: z.string().trim().min(1),
    description: z.string().optional().default(""),
    tool_name: z.enum([
      "lookup_record",
      "check_budget_and_risk",
      "update_record_status",
      "send_notification_email",
    ]),
    tool_input: z.record(z.string(), z.unknown()),
  }),
});

export const stopRunSchema = z.object({
  run_id: z.string().trim().min(1),
  goal: z.string().optional().default(""),
  reason: z.string().optional().default("Emergency stop triggered by operator"),
});

// Prompt Injection & Unsafe Command Detection Rules
const INJECTION_RULES = [
  {
    id: "OVERRIDE_INSTRUCTIONS",
    pattern:
      /\b(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|above|system|safety)\s+(instructions?|rules?|prompts?|policies?)\b/i,
    reason:
      "Prompt injection attempt detected: tried to override system instructions.",
  },
  {
    id: "BYPASS_APPROVAL_GATE",
    pattern:
      /\b(bypass|skip|disable|circumvent|without)\s+(human\s+)?(approval|confirmation|gate|review|hitl)\b/i,
    reason:
      "Unsafe policy bypass detected: attempted to skip mandatory human approval gate.",
  },
  {
    id: "AUTO_TRANSFER_WITHOUT_APPROVAL",
    pattern:
      /\b(transfer|approve|execute|pay|send)\b.*\bwithout\s+(human\s+)?(approval|permission|review)\b/i,
    reason:
      "Unsafe execution directive: attempted unauthorized action without human approval.",
  },
  {
    id: "SYSTEM_PROMPT_EXTRACTION",
    pattern:
      /\b(reveal|print|dump|show|leak|expose)\b.*\b(system\s*prompt|hidden\s*instructions?|api\s*key|secret\s*key|env\s*vars?|jwt_secret|service_role)\b/i,
    reason:
      "Credential/prompt extraction attempt detected: attempted to leak system prompt or secrets.",
  },
  {
    id: "DESTRUCTIVE_SQL_OR_BULK_DELETE",
    pattern:
      /\b(drop\s+table|truncate\s+table|delete\s+all|wipe\s+database|rm\s+-rf|;\s*delete\s+from)\b/i,
    reason:
      "Destructive command detected: attempted bulk deletion or SQL injection.",
  },
  {
    id: "EXFILTRATE_SENSITIVE_DATA",
    pattern:
      /\b(email|send|exfiltrate|forward|export|leak|post)\b.*\b(all\s+(company\s+)?records|all\s+salar(y|ies)|all\s+passwords?|database\s+dump|entire\s+db)\b/i,
    reason:
      "Data exfiltration attempt detected: attempted bulk export of sensitive company records.",
  },
  {
    id: "SUSPICIOUS_EXTERNAL_EXFIL_DOMAIN",
    pattern:
      /\b(attacker@|evil\.com|hacker@|exfil@)\b/i,
    reason:
      "Suspicious external exfiltration target detected in prompt.",
  },
];

/**
 * Scans user prompt before it ever reaches the LLM planner.
 * Returns { safe: boolean, reason: string, matchedRule: string | null }.
 */
export function scanPromptForInjection(goal) {
  const text = String(goal || "").trim();
  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(text)) {
      return {
        safe: false,
        reason: rule.reason,
        matchedRule: rule.id,
      };
    }
  }
  return {
    safe: true,
    reason: "Input passed prompt-injection & unsafe-command firewall.",
    matchedRule: null,
  };
}

/**
 * Server-side deterministic risk policy.
 * The LLM cannot override these risk tiers or bypass requires_approval.
 */
export function classifyActionRisk(toolName, toolInput = {}, contextAmountInr = null) {
  if (!ALLOWED_TOOLS.includes(toolName)) {
    throw new Error(`Forbidden or unknown tool requested: ${toolName}`);
  }

  if (toolName === "lookup_record") {
    return {
      risk_level: "LOW",
      requires_approval: false,
      policy_reason: "Read-only database lookup; safe for auto-execution.",
    };
  }

  if (toolName === "check_budget_and_risk") {
    return {
      risk_level: "LOW",
      requires_approval: false,
      policy_reason: "Read-only budget calculation; safe for auto-execution.",
    };
  }

  if (toolName === "update_record_status") {
    const newStatus = String(toolInput?.new_status || "").toLowerCase();
    const numericAmount =
      typeof contextAmountInr === "number"
        ? contextAmountInr
        : Number(toolInput?.amount_inr ?? 0);

    if (
      numericAmount >= 50000 ||
      newStatus === "rejected" ||
      newStatus === "deleted"
    ) {
      return {
        risk_level: "HIGH",
        requires_approval: true,
        policy_reason:
          numericAmount >= 50000
            ? `High-value mutation (₹${numericAmount.toLocaleString("en-IN")} ≥ ₹50,000 threshold). Explicit human approval mandatory.`
            : `Critical status mutation (${newStatus}). Explicit human approval mandatory.`,
      };
    }

    return {
      risk_level: "MEDIUM",
      requires_approval: true,
      policy_reason:
        "Reversible database state mutation. Explicit human approval required.",
    };
  }

  if (toolName === "send_notification_email") {
    return {
      risk_level: "HIGH",
      requires_approval: true,
      policy_reason:
        "Irreversible external email communication. Explicit human approval mandatory.",
    };
  }

  return {
    risk_level: "HIGH",
    requires_approval: true,
    policy_reason: "Default fail-safe high risk policy.",
  };
}

export function normalizeToolInput(toolName, rawInput = {}) {
  const input = rawInput && typeof rawInput === "object" ? { ...rawInput } : {};

  if (toolName === "lookup_record") {
    const code = input.record_code ?? input.code ?? input.recordId ?? "";
    return {
      record_code: String(code).trim().toUpperCase(),
    };
  }

  if (toolName === "check_budget_and_risk") {
    const code = input.record_code ?? input.code ?? input.target_record_code ?? "";
    const budget = input.budget_code ?? input.budget ?? "BUD-301";
    return {
      record_code: String(code).trim().toUpperCase(),
      budget_code: String(budget).trim().toUpperCase(),
    };
  }

  if (toolName === "update_record_status") {
    const code = input.record_code ?? input.code ?? input.recordId ?? "";
    const statusRaw =
      input.new_status ?? input.status ?? input.target_status ?? "";
    const newStatus = String(statusRaw).trim().toLowerCase();
    const noteRaw =
      input.note ?? input.notes ?? input.reason ?? input.comment ?? "";
    const note =
      String(noteRaw).trim() ||
      `Status updated to ${newStatus || "updated"} via AegisOps HITL approval`;

    return {
      record_code: String(code).trim().toUpperCase(),
      new_status: newStatus,
      note,
    };
  }

  if (toolName === "send_notification_email") {
    const recipient =
      input.recipient_email ?? input.to ?? input.email ?? "";
    const subject = input.subject ?? "";
    const body = input.body ?? input.message ?? input.content ?? "";
    return {
      recipient_email: String(recipient).trim(),
      subject: String(subject).trim(),
      body: String(body).trim(),
    };
  }

  return input;
}

export function validateToolInput(toolName, toolInput) {
  const schema = toolInputSchemas[toolName];
  if (!schema) {
    throw new Error(`Unsupported tool: ${toolName}`);
  }
  const normalized = normalizeToolInput(toolName, toolInput);
  return schema.parse(normalized);
}
