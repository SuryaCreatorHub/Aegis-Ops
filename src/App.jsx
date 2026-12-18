import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertOctagon,
  Bot,
  ClipboardList,
  Database,
  LogOut,
  Shield,
  X,
} from "lucide-react";
import {
  api,
  clearStoredAuth,
  getStoredToken,
  getStoredUser,
  setStoredAuth,
} from "./lib/api";
import { AuthScreen } from "./components/AuthScreen";
import { AgentConsole } from "./components/AgentConsole";
import { RecordsTab } from "./components/RecordsTab";
import { AuditTrailTab } from "./components/AuditTrailTab";

const TABS = [
  { id: "console", label: "Agent Console", icon: Bot },
  { id: "records", label: "Company Records (Live DB)", icon: Database },
  { id: "audit", label: "Audit Trail", icon: ClipboardList },
];

export default function App() {
  const [token, setToken] = useState(() => getStoredToken());
  const [user, setUser] = useState(() => getStoredUser());
  const [activeTab, setActiveTab] = useState("console");

  const [health, setHealth] = useState({ status: "checking", model: "" });
  const [records, setRecords] = useState([]);
  const [storageMode, setStorageMode] = useState("supabase");
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [resettingRecords, setResettingRecords] = useState(false);
  const [auditLogs, setAuditLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [globalError, setGlobalError] = useState("");

  const checkHealth = useCallback(async () => {
    try {
      const res = await api.health();
      setHealth({
        status: res.status === "ok" ? "online" : "degraded",
        model: res.model || "",
      });
    } catch {
      setHealth({ status: "offline", model: "" });
    }
  }, []);

  const loadRecords = useCallback(async () => {
    if (!token) return;
    setRecordsLoading(true);
    try {
      const res = await api.getRecords();
      setRecords(res.records || []);
      setStorageMode(res.storage || "supabase");
      setGlobalError("");
    } catch (err) {
      if (err.status === 401) {
        clearStoredAuth();
        setToken("");
        setUser(null);
      } else {
        setGlobalError(err.message || "Failed to load company records.");
      }
    } finally {
      setRecordsLoading(false);
    }
  }, [token]);

  const loadAuditLogs = useCallback(async () => {
    if (!token) return;
    setLogsLoading(true);
    try {
      const res = await api.getAuditLogs();
      setAuditLogs(res.logs || []);
      setGlobalError("");
    } catch (err) {
      if (err.status === 401) {
        clearStoredAuth();
        setToken("");
        setUser(null);
      } else {
        setGlobalError(err.message || "Failed to load audit logs.");
      }
    } finally {
      setLogsLoading(false);
    }
  }, [token]);

  const refreshAllData = useCallback(async () => {
    await Promise.all([loadRecords(), loadAuditLogs()]);
  }, [loadRecords, loadAuditLogs]);

  useEffect(() => {
    checkHealth();
    const timer = setInterval(checkHealth, 30000);
    return () => clearInterval(timer);
  }, [checkHealth]);

  useEffect(() => {
    if (token) {
      refreshAllData();
    }
  }, [token, refreshAllData]);

  function handleAuthenticated(newToken, newUser) {
    setStoredAuth(newToken, newUser);
    setToken(newToken);
    setUser(newUser);
  }

  function handleLogout() {
    clearStoredAuth();
    setToken("");
    setUser(null);
    setRecords([]);
    setAuditLogs([]);
  }

  async function handleResetRecords() {
    setResettingRecords(true);
    setGlobalError("");
    try {
      const res = await api.resetRecords();
      setRecords(res.records || []);
      await loadAuditLogs();
    } catch (err) {
      setGlobalError(err.message || "Failed to reset demo records.");
    } finally {
      setResettingRecords(false);
    }
  }

  async function handleAuditUndo(auditLogId) {
    setGlobalError("");
    try {
      await api.undoAuditLog(auditLogId);
      await refreshAllData();
    } catch (err) {
      setGlobalError(err.message || "Failed to undo database mutation.");
    }
  }

  function handleTabChange(tabId) {
    setActiveTab(tabId);
    if (tabId === "records") {
      loadRecords();
    } else if (tabId === "audit") {
      loadAuditLogs();
    }
  }

  if (!token || !user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight text-white">
                  AegisOps
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    health.status === "online"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : health.status === "checking"
                      ? "border-slate-700 bg-slate-800 text-slate-300"
                      : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                  }`}
                >
                  <Activity className="h-3 w-3" />
                  {health.status === "online"
                    ? `Backend Online${health.model ? ` · ${health.model}` : ""}`
                    : health.status === "checking"
                    ? "Connecting..."
                    : "Backend Offline"}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Human-in-the-Loop Safe Operations Agent
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-right sm:block">
              <div className="text-xs font-semibold text-white">
                {user.name}
              </div>
              <div className="text-[11px] text-slate-400">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 sm:px-6">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold whitespace-nowrap transition ${
                  active
                    ? "border-indigo-500 text-white"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {globalError && (
          <div className="mb-5 flex items-start justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/40 p-4 text-sm text-rose-200">
            <div className="flex items-start gap-3">
              <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
              <div>
                <div className="font-semibold">Backend Request Error</div>
                <div className="text-xs text-rose-200/90">{globalError}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setGlobalError("")}
              className="cursor-pointer rounded-lg p-1 text-rose-300 hover:bg-rose-900/50"
              aria-label="Dismiss error"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className={activeTab === "console" ? "block" : "hidden"}>
          <AgentConsole onDataChanged={refreshAllData} />
        </div>

        {activeTab === "records" && (
          <RecordsTab
            records={records}
            storageMode={storageMode}
            loading={recordsLoading}
            resetting={resettingRecords}
            onRefresh={loadRecords}
            onReset={handleResetRecords}
          />
        )}

        {activeTab === "audit" && (
          <AuditTrailTab
            logs={auditLogs}
            loading={logsLoading}
            onRefresh={loadAuditLogs}
            onUndo={handleAuditUndo}
          />
        )}
      </main>
    </div>
  );
}
