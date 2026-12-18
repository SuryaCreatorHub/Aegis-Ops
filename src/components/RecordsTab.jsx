import { Database, RefreshCw, RotateCcw } from "lucide-react";
import { StatusBadge } from "./RiskBadge";

export function RecordsTab({
  records,
  storageMode,
  loading,
  resetting,
  onRefresh,
  onReset,
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-300">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">
              Company Records (Live Database)
            </h2>
            <p className="text-xs text-slate-400">
              Source:{" "}
              <span className="font-mono text-slate-300">
                {storageMode === "in_memory_fallback"
                  ? "In-Memory Fallback Dataset (Supabase env vars unset)"
                  : "Supabase PostgreSQL (company_records)"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={resetting}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {resetting ? "Resetting..." : "Reset Demo Data"}
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3.5">Code</th>
                <th className="px-4 py-3.5">Type</th>
                <th className="px-4 py-3.5">Title & Notes</th>
                <th className="px-4 py-3.5">Vendor / Employee</th>
                <th className="px-4 py-3.5">Department</th>
                <th className="px-4 py-3.5 text-right">Amount (INR)</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {records.map((rec) => (
                <tr key={rec.record_code} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3.5 font-mono text-xs font-bold text-cyan-300">
                    {rec.record_code}
                  </td>
                  <td className="px-4 py-3.5 text-xs capitalize text-slate-300">
                    {rec.record_type}
                  </td>
                  <td className="max-w-xs px-4 py-3.5">
                    <div className="font-medium text-white">{rec.title}</div>
                    {rec.notes && (
                      <div className="mt-0.5 text-xs text-slate-400">
                        {rec.notes}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-300">
                    <div>{rec.vendor_or_employee}</div>
                    {rec.contact_email && (
                      <div className="font-mono text-[11px] text-slate-500">
                        {rec.contact_email}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-300">
                    {rec.department}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold text-white">
                    ₹{Number(rec.amount_inr || 0).toLocaleString("en-IN")}
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge status={rec.status} />
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-500">
                    {rec.updated_at
                      ? new Date(rec.updated_at).toLocaleString()
                      : "—"}
                  </td>
                </tr>
              ))}
              {records.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    No records found. Click Reset Demo Data to seed the 4 sample
                    records.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
