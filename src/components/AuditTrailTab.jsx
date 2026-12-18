import { Fragment, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { RiskBadge, StatusBadge } from "./RiskBadge";

const FILTERS = [
  { id: "ALL", label: "All Events" },
  { id: "LOW", label: "Low Risk" },
  { id: "MEDIUM", label: "Medium Risk" },
  { id: "HIGH", label: "High Risk" },
  { id: "blocked", label: "Blocked" },
  { id: "undone", label: "Undone" },
];

export function AuditTrailTab({ logs, loading, onRefresh, onUndo }) {
  const [filter, setFilter] = useState("ALL");
  const [expanded, setExpanded] = useState({});
  const [undoingId, setUndoingId] = useState("");

  const filteredLogs = logs.filter((log) => {
    if (filter === "ALL") return true;
    if (filter === "LOW" || filter === "MEDIUM" || filter === "HIGH") {
      return String(log.risk_level || "").toUpperCase() === filter;
    }
    if (filter === "blocked") {
      return String(log.status || "").toLowerCase() === "blocked";
    }
    if (filter === "undone") {
      return Boolean(log.undone) || String(log.status || "").toLowerCase() === "undone";
    }
    return true;
  });

  function toggleRow(id) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  async function handleUndoClick(logId) {
    if (undoingId) return;
    setUndoingId(logId);
    try {
      await onUndo(logId);
    } finally {
      setUndoingId("");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
            <ClipboardList className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">
              Immutable Operations Audit Trail
            </h2>
            <p className="text-xs text-slate-400">
              Every security block, ADK plan, human approval/rejection, tool
              call, emergency stop, and rollback.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Logs
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              filter === f.id
                ? "border-indigo-500/60 bg-indigo-600/25 text-indigo-200"
                : "border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3.5">Timestamp</th>
                <th className="px-4 py-3.5">Operator</th>
                <th className="px-4 py-3.5">Action Type</th>
                <th className="px-4 py-3.5">Tool</th>
                <th className="px-4 py-3.5">Risk</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filteredLogs.map((log) => {
                const isOpen = Boolean(expanded[log.id]);
                const canUndo = Boolean(log.previous_state) && !log.undone;

                return (
                  <Fragment key={log.id}>
                    <tr className="hover:bg-slate-800/30">
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-400">
                        {log.created_at
                          ? new Date(log.created_at).toLocaleString()
                          : "—"}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-300">
                        {log.user_email}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-mono text-xs font-semibold text-white">
                          {log.action_type}
                        </div>
                        {log.goal && (
                          <div className="mt-0.5 max-w-xs truncate text-[11px] text-slate-400">
                            {log.goal}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-cyan-300">
                        {log.tool_name || "—"}
                      </td>
                      <td className="px-4 py-3.5">
                        <RiskBadge level={log.risk_level} />
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusBadge
                          status={log.undone ? "undone" : log.status}
                        />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          {canUndo && (
                            <button
                              type="button"
                              disabled={undoingId === log.id}
                              onClick={() => handleUndoClick(log.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-purple-400/40 bg-purple-600/80 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {undoingId === log.id ? "Undoing..." : "Undo"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => toggleRow(log.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            JSON
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-slate-950/75">
                        <td colSpan={7} className="px-4 py-4">
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase text-slate-500">
                                Input Payload
                              </div>
                              <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-[11px] text-slate-300">
                                {JSON.stringify(log.input_payload, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase text-slate-500">
                                Output Payload
                              </div>
                              <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-[11px] text-emerald-300/90">
                                {JSON.stringify(log.output_payload, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}

              {filteredLogs.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    No audit log entries match this filter yet.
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
