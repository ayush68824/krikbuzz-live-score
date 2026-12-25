const TOKEN_KEY = "kb_token";
const USER_KEY = "kb_user";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function getUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

export function setSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

function friendlyNetworkError(err) {
  const msg = String(err?.message || "");
  if (msg === "Failed to fetch" || err?.name === "TypeError") {
    return "Cannot reach the match server. Start the API (`npm run dev`) and retry.";
  }
  return msg || "Request failed";
}

export async function api(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    const wrapped = new Error(friendlyNetworkError(err));
    wrapped.cause = err;
    throw wrapped;
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || res.statusText };
  }
  if (!res.ok) {
    const authPath = path.includes("/auth/login") || path.includes("/auth/signup");
    if (res.status === 401 && !authPath) {
      clearSession();
      if (typeof window !== "undefined") window.dispatchEvent(new Event("kb-auth-lost"));
    }
    const message =
      res.status === 401 && !authPath
        ? "Session expired. Please sign in again."
        : data?.error || res.statusText;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function wsUrl(matchId, since) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}
