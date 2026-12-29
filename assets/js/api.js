import { API_BASE } from "./config.js";

export function getToken() { return sessionStorage.getItem("spendly_token") || ""; }
export function setToken(token) { sessionStorage.setItem("spendly_token", token); }
export function clearToken() { sessionStorage.removeItem("spendly_token"); }

export async function api(path, { method = "GET", body } = {}) {
  const headers = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API_BASE}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({ ok: false, error: "INVALID_SERVER_RESPONSE" }));
  if (response.status === 401) clearToken();
  if (!response.ok || !result.ok) throw new Error(result.error || `HTTP_${response.status}`);
  return result.data;
}
