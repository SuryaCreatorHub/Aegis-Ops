import { ShieldAlert, ShieldCheck, ShieldQuestion } from "lucide-react";

export function RiskBadge({ level }) {
  const normalized = String(level || "LOW").toUpperCase();

  if (normalized === "HIGH") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-rose-300">
        <ShieldAlert className="h-3.5 w-3.5" />
        HIGH RISK
      </span>
    );
  }

  if (normalized === "MEDIUM") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-amber-300">
        <ShieldQuestion className="h-3.5 w-3.5" />
        MEDIUM RISK
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-emerald-300">
      <ShieldCheck className="h-3.5 w-3.5" />
      LOW RISK
    </span>
  );
}

const STATUS_STYLES = {
  pending: "border-slate-700 bg-slate-800/80 text-slate-300",
  running: "border-cyan-500/40 bg-cyan-500/15 text-cyan-300 animate-pulse",
  awaiting_approval: "border-amber-500/50 bg-amber-500/20 text-amber-200",
  done: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  approved: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  active: "border-indigo-500/40 bg-indigo-500/15 text-indigo-300",
  rejected: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  blocked: "border-rose-500/60 bg-rose-500/20 text-rose-200",
  stopped: "border-rose-500/50 bg-rose-500/15 text-rose-300",
  undone: "border-purple-500/40 bg-purple-500/15 text-purple-300",
  flagged: "border-amber-500/40 bg-amber-500/15 text-amber-300",
};

export function StatusBadge({ status }) {
  const key = String(status || "pending").toLowerCase();
  const cls = STATUS_STYLES[key] || STATUS_STYLES.pending;
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${cls}`}
    >
      {key.replaceAll("_", " ")}
    </span>
  );
}
