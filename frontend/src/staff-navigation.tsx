import type { MouseEvent } from "react";

export const NAV_BY_ROLE: Record<string, [string, string][]> = {
  regional_officer: [
    ["/region/incidents", "Incident inbox"],
    ["/region", "Region overview"],
    ["/catalogue", "All cities"],
    ["/map", "Map"],
    ["/compare", "Compare"],
    ["/region/advisories", "Advisories"],
    ["/region/requisitions", "Requisitions"],
    ["/profile", "Profile"],
  ],
  provincial_admin: [
    ["/province", "Province overview"],
    ["/catalogue", "All cities"],
    ["/map", "Map"],
    ["/compare", "Compare"],
    ["/province/incidents", "Incident summary"],
    ["/province/requisitions", "Requisitions"],
    ["/profile", "Profile"],
  ],
  super_admin: [
    ["/admin/requisitions", "Review requisitions"],
    ["/admin", "National overview"],
    ["/admin/operations", "Operations"],
    ["/catalogue", "All cities"],
    ["/map", "Map"],
    ["/compare", "Compare"],
    ["/admin/incidents", "Incident summary"],
    ["/admin/accounts", "Accounts"],
    ["/admin/feedback", "Feedback summary"],
    ["/profile", "Profile"],
  ],
};

export function navClick(event: MouseEvent<HTMLAnchorElement>, go: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  event.preventDefault();
  go();
}

export function readQueryStatus(allowed: readonly string[], fallback: string): string {
  const param = new URLSearchParams(window.location.search).get("status");
  return param && allowed.includes(param) ? param : fallback;
}

export function syncQueryParam(key: string, value: string | null) {
  const params = new URLSearchParams(window.location.search);
  if (value === null) params.delete(key);
  else params.set(key, value);
  const qs = params.toString();
  const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  if (next !== window.location.pathname + window.location.search) {
    window.history.replaceState(null, "", next);
  }
}
