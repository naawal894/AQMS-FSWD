export type Profile = {
  id: number;
  name: string;
  email: string;
  role: string;
  province_id: number | null;
  region_id: number | null;
  email_verified_at: string | null;
};

export type City = {
  id: number;
  name: string;
  region_id: number;
  latitude: number | null;
  longitude: number | null;
};

export type Region = { id: number; name: string; province_id: number };
export type Province = { id: number; name: string };

export type RoleApplicationRecord = {
  id: number;
  user_id: number;
  user_name: string;
  user_email: string;
  requested_role: "regional_officer" | "provincial_admin";
  province_id: number | null;
  region_id: number | null;
  reason: string;
  status: "pending" | "approved" | "denied";
  admin_remark: string | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
  created_at: string;
};

export type Observation = {
  aqi: number;
  recorded_at: string;
  fetched_at: string | null;
  source: string;
  dominant_pollutant: string | null;
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  co: number | null;
  station_id?: string | null;
};

export type Snapshot = {
  city: City;
  observation: Observation | null;
  freshness: string;
  provider_status: string | null;
  station_configured?: boolean;
  estimate?: Observation | null;
  display_kind?: "station" | "estimate" | "unavailable";
};

export function epoch(value: string) {
  return Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : value + "Z");
}

export function timestamp(value: string) {
  const date = epoch(value);
  if (!Number.isFinite(date)) return "Time unavailable";
  return new Intl.DateTimeFormat("en-PK", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi",
  }).format(date) + " PKT";
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfter = 4) { super(message); }
}

export type RequestApi = <T>(path: string, init?: RequestInit) => Promise<T>;

export async function request<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", "Bearer " + token);
  const response = await fetch("/api/v1" + path, {...init, headers});
  if (response.status === 204) return undefined as T;
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (response.status === 429) {
      const seconds = Math.max(1, Math.min(3600, Number(response.headers.get("Retry-After")) || 4));
      throw new ApiError(429, `Too many requests. Try again in ${seconds} seconds.`, Math.ceil(seconds));
    }
    const issue = Array.isArray(error?.detail) ? error.detail[0] : null;
    const field = issue?.loc?.at(-1);
    if (response.status === 422 && typeof field === "string" && typeof issue.msg === "string") {
      const label = field.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
      throw new ApiError(422, label + ": " + issue.msg.replace(/^Value error, /i, ""));
    }
    throw new ApiError(response.status, typeof error?.detail === "string"
      ? error.detail : response.status === 422 ? "Check the form fields and try again."
      : "The server could not complete this request.");
  }
  return response.json();
}
