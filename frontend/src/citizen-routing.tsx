import type { MouseEvent } from "react";

export const pages = {
  "/monitor": "Air quality", "/catalogue": "All cities", "/map": "Map", "/compare": "Compare", "/favorites": "Favorites",
  "/alerts": "Alerts", "/reports": "Report incident", "/reports/status": "My report", "/feedback": "Feedback", "/profile": "Profile",
};
export type CitizenPath = keyof typeof pages;
export type WorkflowPage = "alerts" | "reports" | "reports/status" | "feedback" | "profile";
export type CitizenNavigate = (path: CitizenPath, city?: number) => void;

function validPath(path: string): path is CitizenPath {
  return Object.hasOwn(pages, path);
}

export function readLocation() {
  const {pathname, search} = window.location;
  const normalized = pathname === "/" ? "/monitor" : pathname;
  const city = Number(new URLSearchParams(search).get("city"));
  const allowed = validPath(normalized);
  return {
    path: (allowed ? normalized : "/monitor") as CitizenPath,
    rawPathname: normalized,
    allowed,
    city: Number.isSafeInteger(city) && city > 0 ? city : undefined,
  };
}

export function href(path: CitizenPath, city?: number) {
  return city === undefined ? path : `${path}?city=${city}`;
}

export function navigateLink(event: MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  event.preventDefault();
  navigate();
}
