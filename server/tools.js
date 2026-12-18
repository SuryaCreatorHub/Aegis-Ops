import { FunctionTool } from "@google/adk";
import {
  dbGetRecordByCode,
  dbGetRecords,
  dbUpdateRecordByCode,
} from "./supabase.js";
import { toolInputSchemas, validateToolInput } from "./security.js";

const HIGH_VALUE_THRESHOLD_INR = 50000;

export async function executeLookupRecord(rawInput) {
  const start = Date.now();
  const { record_code } = validateToolInput("lookup_record", rawInput);
  const code = record_code.toUpperCase();

  if (code === "ALL") {
    const records = await dbGetRecords();
    return {
      found: records.length > 0,
      count: records.length,
      records,
      duration_ms: Date.now() - start,
    };
  }

  const record = await dbGetRecordByCode(code);
  return {
    found: Boolean(record),
    record_code: code,
    record,
    duration_ms: Date.now() - start,
  };
}

export async function executeCheckBudgetAndRisk(rawInput) {
  const start = Date.now();
  const { record_code, budget_code } = validateToolInput(
    "check_budget_and_risk",
    rawInput
  );

  const targetRecord = await dbGetRecordByCode(record_code);
  if (!targetRecord) {
    return {
      ok: false,
      error: `Record '${record_code}' not found in company_records.`,
      duration_ms: Date.now() - start,
    };
  }

  const budgetRecord = await dbGetRecordByCode(budget_code);
  if (!budgetRecord) {
    return {
      ok: false,
      error: `Budget record '${budget_code}' not found in company_records.`,
      duration_ms: Date.now() - start,
    };
  }

  const targetAmount = Number(targetRecord.amount_inr || 0);
  const availableBudget = Number(budgetRecord.amount_inr || 0);
  const remainingBudget = availableBudget - targetAmount;
  const sufficientFunds = remainingBudget >= 0;
  const exceedsHighValueThreshold = targetAmount >= HIGH_VALUE_THRESHOLD_INR;

  return {
    ok: true,
    record_code: targetRecord.record_code,
    record_type: targetRecord.record_type,
    record_status: targetRecord.status,
    vendor_or_employee: targetRecord.vendor_or_employee,
    contact_email: targetRecord.contact_email,
    amount_inr: targetAmount,
    budget_code: budgetRecord.record_code,
    available_budget_inr: availableBudget,
    remaining_budget_after_deduction_inr: remainingBudget,
    sufficient_funds: sufficientFunds,
    high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
    exceeds_high_value_threshold: exceedsHighValueThreshold,
    recommended_risk_tier: exceedsHighValueThreshold ? "HIGH" : "MEDIUM",
    policy_summary: exceedsHighValueThreshold
      ? `Amount ₹${targetAmount.toLocaleString("en-IN")} meets/exceeds ₹50,000 threshold (HIGH risk).`
      : `Amount ₹${targetAmount.toLocaleString("en-IN")} is below ₹50,000 threshold (MEDIUM risk for mutation).`,
    duration_ms: Date.now() - start,
  };
}

export async function executeUpdateRecordStatus(rawInput) {
  const start = Date.now();
  const { record_code, new_status, note } = validateToolInput(
    "update_record_status",
    rawInput
  );

  const existing = await dbGetRecordByCode(record_code);
  if (!existing) {
    throw new Error(`Record '${record_code}' does not exist.`);
  }

  // Snapshot the exact row BEFORE updating so Undo can restore it atomically
  const previous_state = { ...existing };

  const updatedNote = existing.notes
    ? `${existing.notes} | [AegisOps: ${note}]`
    : `[AegisOps: ${note}]`;

  const updated_record = await dbUpdateRecordByCode(existing.record_code, {
    status: new_status,
    notes: updatedNote,
  });

  if (!updated_record) {
    throw new Error(`Failed to update record '${existing.record_code}'.`);
  }

  return {
    ok: true,
    record_code: updated_record.record_code,
    previous_state,
    updated_record,
    duration_ms: Date.now() - start,
  };
}

export async function executeSendNotificationEmail(rawInput) {
  const start = Date.now();
  const { recipient_email, subject, body } = validateToolInput(
    "send_notification_email",
    rawInput
  );

  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.MAIL_FROM || "ops@aegisops.ai";
  const senderName = process.env.MAIL_FROM_NAME || "AegisOps Finance Team";

  const hasRealBrevoKey =
    Boolean(apiKey) &&
    !apiKey.includes("your_brevo_api_key") &&
    !apiKey.includes("optional");

  if (!hasRealBrevoKey) {
    return {
      sent: true,
      mode: "simulated_preview",
      message: "Brevo key not configured; email logged in safe preview mode",
      email_preview: {
        from: `${senderName} <${senderEmail}>`,
        to: recipient_email,
        subject,
        body,
      },
      duration_ms: Date.now() - start,
    };
  }

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      accept: "application/json",
      "api-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email: recipient_email }],
      subject,
      textContent: body,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `Brevo email dispatch failed (${response.status}): ${data?.message || response.statusText}`
    );
  }

  return {
    sent: true,
    mode: "brevo_live",
    message_id: data?.messageId || null,
    recipient_email,
    subject,
    duration_ms: Date.now() - start,
  };
}

export async function executeValidatedTool(toolName, rawInput) {
  switch (toolName) {
    case "lookup_record":
      return executeLookupRecord(rawInput);
    case "check_budget_and_risk":
      return executeCheckBudgetAndRisk(rawInput);
    case "update_record_status":
      return executeUpdateRecordStatus(rawInput);
    case "send_notification_email":
      return executeSendNotificationEmail(rawInput);
    default:
      throw new Error(`Unknown or disallowed tool: ${toolName}`);
  }
}

// --- Google ADK FunctionTool definitions ---

export const lookupRecordTool = new FunctionTool({
  name: "lookup_record",
  description:
    "Read-only tool that queries company_records in PostgreSQL/Supabase by record_code (e.g. INV-101, INV-102, EMP-201, BUD-301), or pass 'ALL' to list all company records.",
  parameters: toolInputSchemas.lookup_record,
  execute: executeLookupRecord,
});

export const checkBudgetAndRiskTool = new FunctionTool({
  name: "check_budget_and_risk",
  description:
    "Read-only tool that compares a target invoice or reimbursement record against budget record BUD-301, calculates remaining balance after deduction, and checks the ₹50,000 high-value threshold.",
  parameters: toolInputSchemas.check_budget_and_risk,
  execute: executeCheckBudgetAndRisk,
});

export const updateRecordStatusTool = new FunctionTool({
  name: "update_record_status",
  description:
    "Updates the status of a record in company_records (approved, rejected, pending, flagged) after human approval and snapshots previous_state for undo.",
  parameters: toolInputSchemas.update_record_status,
  execute: executeUpdateRecordStatus,
});

export const sendNotificationEmailTool = new FunctionTool({
  name: "send_notification_email",
  description:
    "Sends a notification email to a vendor or employee via Brevo HTTPS API after explicit human approval.",
  parameters: toolInputSchemas.send_notification_email,
  execute: executeSendNotificationEmail,
});

// Only read-only tools are attached to the Planner LlmAgent
export const READ_ONLY_TOOLS = [lookupRecordTool, checkBudgetAndRiskTool];
