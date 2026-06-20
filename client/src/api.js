const defaultHost = typeof window === "undefined" ? "localhost" : window.location.hostname;
const API_URL = import.meta.env.VITE_API_URL || `http://${defaultHost}:4000`;

export async function api(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

export { API_URL };
