import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const isConfigured =
  Boolean(supabaseUrl) &&
  Boolean(supabaseKey) &&
  !supabaseUrl.includes("your_supabase_url") &&
  !supabaseKey.includes("your_supabase_service_role_key");

export const supabase = isConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    })
  : null;

export function isUsingFallbackDb() {
  return !supabase;
}

export const INITIAL_DEMO_RECORDS = [
  {
    record_code: "INV-101",
    record_type: "invoice",
    title: "Cloud Infrastructure Monthly Invoice (GCP/Compute)",
    vendor_or_employee: "CloudScale Systems Pvt Ltd",
    contact_email: "billing@cloudscale.example.com",
    amount_inr: 24500,
    status: "pending",
    department: "IT",
    notes: "Monthly cloud hosting & database cluster usage",
  },
  {
    record_code: "INV-102",
    record_type: "invoice",
    title: "Enterprise Security Audit & Penetration Test",
    vendor_or_employee: "CyberShield Partners",
    contact_email: "accounts@cybershield.example.com",
    amount_inr: 85000,
    status: "pending",
    department: "IT",
    notes: "Annual SOC2 compliance & external pen-test engagement",
  },
  {
    record_code: "EMP-201",
    record_type: "reimbursement",
    title: "Client Onsite Travel & Accommodation Reimbursement",
    vendor_or_employee: "Aarav Sharma (Sr. Solutions Architect)",
    contact_email: "aarav.sharma@aegisops.example.com",
    amount_inr: 18500,
    status: "pending",
    department: "Operations",
    notes: "Bengaluru client workshop flights & hotel receipts verified",
  },
  {
    record_code: "BUD-301",
    record_type: "budget",
    title: "Q4 IT & Security Operations Budget",
    vendor_or_employee: "IT Finance Cost Center",
    contact_email: "finance-ops@aegisops.example.com",
    amount_inr: 200000,
    status: "active",
    department: "IT",
    notes: "Available remaining quarterly allocation",
  },
];

// Clean in-memory fallback store used ONLY when Supabase env vars are omitted
const memoryStore = {
  records: INITIAL_DEMO_RECORDS.map((r) => ({
    id: crypto.randomUUID(),
    ...r,
    updated_at: new Date().toISOString(),
  })),
  users: [],
  auditLogs: [],
};

export async function dbGetRecords() {
  if (!supabase) {
    return [...memoryStore.records].sort((a, b) =>
      a.record_code.localeCompare(b.record_code)
    );
  }
  const { data, error } = await supabase
    .from("company_records")
    .select("*")
    .order("record_code", { ascending: true });
  if (error) throw new Error(`Supabase records query failed: ${error.message}`);
  return data || [];
}

export async function dbGetRecordByCode(recordCode) {
  const code = String(recordCode || "").trim().toUpperCase();
  if (!supabase) {
    return (
      memoryStore.records.find((r) => r.record_code.toUpperCase() === code) ||
      null
    );
  }
  const { data, error } = await supabase
    .from("company_records")
    .select("*")
    .eq("record_code", code)
    .maybeSingle();
  if (error) throw new Error(`Supabase record lookup failed: ${error.message}`);
  return data || null;
}

export async function dbUpdateRecordByCode(recordCode, patch) {
  const code = String(recordCode || "").trim().toUpperCase();
  const payload = {
    ...patch,
    updated_at: new Date().toISOString(),
  };

  if (!supabase) {
    const idx = memoryStore.records.findIndex(
      (r) => r.record_code.toUpperCase() === code
    );
    if (idx === -1) return null;
    memoryStore.records[idx] = { ...memoryStore.records[idx], ...payload };
    return memoryStore.records[idx];
  }

  const { data, error } = await supabase
    .from("company_records")
    .update(payload)
    .eq("record_code", code)
    .select()
    .single();
  if (error) throw new Error(`Supabase record update failed: ${error.message}`);
  if (!data) {
    throw new Error(
      `Supabase record update returned no row for '${code}'. Verify record exists and RLS/service-role permissions allow updates.`
    );
  }
  return data;
}

export async function dbResetDemoRecords() {
  if (!supabase) {
    memoryStore.records = INITIAL_DEMO_RECORDS.map((r) => ({
      id: crypto.randomUUID(),
      ...r,
      updated_at: new Date().toISOString(),
    }));
    return memoryStore.records;
  }

  const rows = INITIAL_DEMO_RECORDS.map((r) => ({
    ...r,
    updated_at: new Date().toISOString(),
  }));

  const { data, error } = await supabase
    .from("company_records")
    .upsert(rows, { onConflict: "record_code" })
    .select()
    .order("record_code", { ascending: true });
  if (error) throw new Error(`Supabase reset failed: ${error.message}`);
  return data;
}

export async function dbFindUserByEmail(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!supabase) {
    return memoryStore.users.find((u) => u.email === normalized) || null;
  }
  const { data, error } = await supabase
    .from("users")
    .select("*")
    .eq("email", normalized)
    .maybeSingle();
  if (error) throw new Error(`Supabase user lookup failed: ${error.message}`);
  return data || null;
}

export async function dbCreateUser({ email, name, password_hash, role = "operator" }) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!supabase) {
    const newUser = {
      id: crypto.randomUUID(),
      email: normalized,
      name,
      password_hash,
      role,
      created_at: new Date().toISOString(),
    };
    memoryStore.users.push(newUser);
    return newUser;
  }

  const { data, error } = await supabase
    .from("users")
    .insert({ email: normalized, name, password_hash, role })
    .select()
    .single();
  if (error) throw new Error(`Supabase user creation failed: ${error.message}`);
  return data;
}

export async function dbInsertAuditLog(entry) {
  const row = {
    run_id: entry.run_id,
    user_email: entry.user_email || "operator@aegisops.ai",
    action_type: entry.action_type,
    tool_name: entry.tool_name || null,
    risk_level: entry.risk_level || "LOW",
    status: entry.status || "logged",
    goal: entry.goal || null,
    input_payload: entry.input_payload ?? null,
    output_payload: entry.output_payload ?? null,
    previous_state: entry.previous_state ?? null,
    undone: Boolean(entry.undone),
    duration_ms: entry.duration_ms ?? null,
  };

  if (!supabase) {
    const saved = {
      id: crypto.randomUUID(),
      ...row,
      created_at: new Date().toISOString(),
    };
    memoryStore.auditLogs.unshift(saved);
    return saved;
  }

  const { data, error } = await supabase
    .from("audit_logs")
    .insert(row)
    .select()
    .single();
  if (error) throw new Error(`Supabase audit log insert failed: ${error.message}`);
  return data;
}

export async function dbGetAuditLogs({ risk_level, status, limit = 100 } = {}) {
  if (!supabase) {
    return memoryStore.auditLogs
      .filter((log) => (!risk_level || log.risk_level === risk_level))
      .filter((log) => (!status || log.status === status))
      .slice(0, limit);
  }

  let query = supabase
    .from("audit_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (risk_level) query = query.eq("risk_level", risk_level);
  if (status) query = query.eq("status", status);

  const { data, error } = await query;
  if (error) throw new Error(`Supabase audit log query failed: ${error.message}`);
  return data || [];
}

export async function dbGetAuditLogById(id) {
  if (!supabase) {
    return memoryStore.auditLogs.find((l) => l.id === id) || null;
  }
  const { data, error } = await supabase
    .from("audit_logs")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Supabase audit log fetch failed: ${error.message}`);
  return data || null;
}

export async function dbMarkAuditLogUndone(id) {
  if (!supabase) {
    const idx = memoryStore.auditLogs.findIndex((l) => l.id === id);
    if (idx === -1) return null;
    memoryStore.auditLogs[idx] = { ...memoryStore.auditLogs[idx], undone: true };
    return memoryStore.auditLogs[idx];
  }
  const { data, error } = await supabase
    .from("audit_logs")
    .update({ undone: true })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(`Supabase audit log update failed: ${error.message}`);
  return data;
}
