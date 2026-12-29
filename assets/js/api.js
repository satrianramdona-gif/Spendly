import { API_BASE } from "./config.js";

let loadingCount = 0;
let loadingTimer = null;
let loadingStartedAt = 0;

export function showLoading(message = "Sedang memproses...") {
  const overlay = document.getElementById("loadingOverlay");
  const label = document.getElementById("loadingMessage");
  if (!overlay) return;
  clearTimeout(loadingTimer);
  loadingCount += 1;
  if (label) label.textContent = message;
  if (loadingCount === 1) {
    loadingStartedAt = Date.now();
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add("is-visible"));
    document.body.setAttribute("aria-busy", "true");
  }
}

export function hideLoading() {
  const overlay = document.getElementById("loadingOverlay");
  if (!overlay) return;
  loadingCount = Math.max(0, loadingCount - 1);
  if (loadingCount > 0) return;
  const remaining = Math.max(0, 380 - (Date.now() - loadingStartedAt));
  clearTimeout(loadingTimer);
  loadingTimer = setTimeout(() => {
    if (loadingCount > 0) return;
    overlay.classList.remove("is-visible");
    document.body.removeAttribute("aria-busy");
    setTimeout(() => {
      if (loadingCount === 0) overlay.hidden = true;
    }, 220);
  }, remaining);
}

export async function withLoading(message, task) {
  showLoading(message);
  try { return await task(); }
  finally { hideLoading(); }
}

export function getToken() { return sessionStorage.getItem("spendly_token") || ""; }
export function setToken(token) { sessionStorage.setItem("spendly_token", token); }
export function clearToken() { sessionStorage.removeItem("spendly_token"); }

function loadingLabel(path, method) {
  if (method === "POST") return "Menyimpan pengeluaran...";
  if (method === "DELETE") return "Menghapus transaksi...";
  if (path.includes("/auth/me")) return "Memeriksa sesi...";
  if (path.includes("/analytics")) return "Memperbarui ringkasan...";
  if (path.includes("/transactions")) return "Memuat riwayat transaksi...";
  return "Memuat data SPENDLY...";
}

export async function api(path, { method = "GET", body } = {}) {
  return withLoading(loadingLabel(path, method), async () => {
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
  });
}
