export const ROLE_LABELS: Record<string, string> = {
  citizen: "Citizen",
  regional_officer: "Regional Officer",
  provincial_admin: "Provincial Admin",
  provincial_officer: "Provincial Admin",
  super_admin: "Super Admin",
};

export function defaultLandingForRole(role: string): string {
  if (role === "regional_officer") return "/region/incidents?status=pending";
  if (role === "provincial_admin") return "/province";
  if (role === "super_admin") return "/admin/requisitions?status=pending";
  return "/monitor";
}

export function isRouteAllowedForRole(role: string, pathname: string): boolean {
  if (pathname === "/catalogue" || pathname === "/map" || pathname === "/compare" || pathname === "/profile") return true;
  if (role === "citizen") {
    return ["/monitor", "/favorites", "/alerts", "/reports", "/reports/status", "/feedback"].includes(pathname);
  }
  if (role === "regional_officer") {
    return ["/region", "/region/incidents", "/region/advisories", "/region/requisitions"].includes(pathname);
  }
  if (role === "provincial_admin") {
    return ["/province", "/province/incidents", "/province/requisitions"].includes(pathname);
  }
  if (role === "super_admin") {
    return ["/admin", "/admin/operations", "/admin/requisitions", "/admin/incidents", "/admin/accounts", "/admin/feedback"].includes(pathname);
  }
  return false;
}

export function StatusBadge({status}: {status: string}) {
  return <span className="civic-status">
    <span className={`civic-dot civic-dot-${status}`} aria-hidden="true" />
    {status}
  </span>;
}
