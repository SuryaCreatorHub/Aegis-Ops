const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:3000").replace(
  /\/$/,
  ""
);

const TOKEN_KEY = "aegisops_jwt_token";
const USER_KEY = "aegisops_user";

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredAuth(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearStoredAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = {
    "Content-Type": "application/json",
  };

  if (auth) {
    const token = getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  health: () => request("/health", { auth: false }),
  register: (payload) =>
    request("/api/auth/register", { method: "POST", body: payload, auth: false }),
  login: (payload) =>
    request("/api/auth/login", { method: "POST", body: payload, auth: false }),
  demoLogin: () =>
    request("/api/auth/demo-login", { method: "POST", auth: false }),
  getRecords: () => request("/api/records"),
  resetRecords: () => request("/api/records/reset", { method: "POST" }),
  getAuditLogs: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.risk_level) qs.set("risk_level", params.risk_level);
    if (params.status) qs.set("status", params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request(`/api/audit-logs${suffix}`);
  },
  planAgent: (goal) =>
    request("/api/agent/plan", { method: "POST", body: { goal } }),
  executeStep: (payload) =>
    request("/api/agent/execute-step", { method: "POST", body: payload }),
  stopAgent: (payload) =>
    request("/api/agent/stop", { method: "POST", body: payload }),
  undoAuditLog: (auditLogId) =>
    request(`/api/agent/undo/${auditLogId}`, { method: "POST" }),
};
