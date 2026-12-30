import { CityHistory, CityForecast, CityComparison } from "./lazy-city-trends";
import { ROLE_LABELS, isRouteAllowedForRole, defaultLandingForRole } from "./portal-routes";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ApiError, request, timestamp } from "./api";
import type { Profile, Province, Region, RequestApi, Snapshot } from "./api";
import { useMonitoringRefresh, useResource } from "./citizen-data";
import { CityDirectory } from "./city-directory";
import { PortalHeader } from "./portal-header";
import { NAV_BY_ROLE, navClick } from "./staff-navigation";
import { OverviewMonitoring } from "./staff-monitoring";
import { StaffMapSection } from "./staff-map";
import { RegionalIncidentInbox } from "./staff-incidents";
import { RegionalAdvisories } from "./staff-advisories";
import { RequisitionsSection } from "./staff-requisitions";
import { IncidentSummaryTable } from "./staff-incident-summary";
import { SuperAdminAccounts } from "./staff-accounts";
import { SuperAdminFeedback } from "./staff-feedback";

export type { IncidentRecord, RequisitionRecord } from "./staff-records";

const Operations = lazy(() => import("./operations"));

export function StaffPortal({token, profile, onSignOut, renderProfile}: {
  token: string;
  profile: Profile;
  onSignOut: () => void;
  renderProfile: (regions: Region[], provinces: Province[]) => ReactNode;
}) {
  const navItems = NAV_BY_ROLE[profile.role] ?? NAV_BY_ROLE.regional_officer;
  const landing = defaultLandingForRole(profile.role);
  const landingPathname = landing.split("?")[0];
  const directoryCity = Number(new URLSearchParams(window.location.search).get("city")) || undefined;
  const [mapCity, setMapCity] = useState<number | undefined>(directoryCity);
  const overview = profile.role === "regional_officer" ? "/region" : profile.role === "provincial_admin" ? "/province" : "/admin";
  const [pathname, setPathname] = useState(() =>
    window.location.pathname === "/" ? landingPathname : window.location.pathname
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [revision, setRevision] = useMonitoringRefresh([overview, "/catalogue", "/compare", "/map"].includes(pathname));
  const headingRef = useRef<HTMLHeadingElement>(null);

  const api: RequestApi = useCallback(async <T,>(path: string, init?: RequestInit) => {
    try {
      return await request<T>(path, token, init);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !init?.signal?.aborted) onSignOut();
      throw err;
    }
  }, [token, onSignOut]);

  const catalogue = useResource<Snapshot[]>(api, "/cities", revision);
  const regions = useResource<Region[]>(api, "/regions", revision);
  const provinces = useResource<Province[]>(api, "/provinces", revision);

  useEffect(() => {
    if (
      window.location.pathname === "/" ||
      window.location.pathname === "/sign-in" ||
      window.location.pathname === "/create-account"
    ) {
      window.history.replaceState(null, "", landing);
      setPathname(landingPathname);
    }
    const onPop = () => { setPathname(window.location.pathname); setMenuOpen(false); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [landing, landingPathname]);

  const allowed = isRouteAllowedForRole(profile.role, pathname);
  const currentTitle = !allowed
    ? "Access denied"
    : navItems.find(([path]) => path === pathname)?.[1] ?? ROLE_LABELS[profile.role] ?? "Portal";

  useEffect(() => { document.title = `${currentTitle} · AQMS`; }, [currentTitle]);

  function navigate(target: string) {
    const targetPathname = target.split("?")[0];
    if (target === window.location.pathname + window.location.search) return;
    window.history.pushState(null, "", target);
    setPathname(targetPathname);
    setMenuOpen(false);
    window.scrollTo(0, 0);
    headingRef.current?.focus({preventScroll: true});
  }

  const scopeBadge = useMemo(() => {
    const roleText = ROLE_LABELS[profile.role] ?? profile.role;
    if (profile.role === "regional_officer" && regions.data?.[0]) return `${roleText} · ${regions.data[0].name}`;
    if (profile.role === "provincial_admin" && provinces.data?.[0]) return `${roleText} · ${provinces.data[0].name}`;
    if (profile.role === "super_admin") return `${roleText} · National`;
    return roleText;
  }, [profile.role, regions.data, provinces.data]);

  const isMonitoringPath = (path: string) => ["/region", "/province", "/admin", "/catalogue", "/map", "/compare"].includes(path);
  const renderNavigation = (items: typeof navItems) => items.map(([path, label]) => {
      const targetHref = path === landingPathname ? landing : path;
      return (
        <li key={path}>
          <a href={targetHref} aria-current={pathname === path ? "page" : undefined}
            onClick={e => navClick(e, () => navigate(targetHref))}>
            {label}
          </a>
        </li>
      );
    });

  const cities = catalogue.data ?? [];
  const regionList = regions.data ?? [];
  const provinceList = provinces.data ?? [];

  return <div className="citizen-shell">
    <a className="citizen-skip" href="#staff-main">Skip to content</a>
    <PortalHeader homeHref={landing} onHome={event => navClick(event, () => navigate(landing))}
      accountName={profile.name} onSignOut={onSignOut} navigationLabel="Portal navigation"
      menuOpen={menuOpen} onMenuChange={setMenuOpen} scope={scopeBadge}
      primaryNav={renderNavigation(navItems.filter(([path]) => isMonitoringPath(path)))}
      secondaryNav={renderNavigation(navItems.filter(([path]) => !isMonitoringPath(path)))} />
    <div className="citizen-layout">
      <main className="citizen-main" id="staff-main" tabIndex={-1}>
        <div className="citizen-page-heading">
          <h1 ref={headingRef} tabIndex={-1}>{currentTitle}</h1>
          <button type="button" className="secondary" disabled={catalogue.refreshing} onClick={() => setRevision(v => v + 1)}>
            Refresh data
          </button>
        </div>

        {catalogue.stale && catalogue.updated && <p role="status" className="citizen-notice">
          Refresh failed. Showing the last successful city update from {timestamp(new Date(catalogue.updated).toISOString())}.
        </p>}
        {!allowed && (
          <section className="citizen-panel" role="alert">
            <h2>403 — This role cannot access {pathname}</h2>
            <p className="citizen-note" style={{marginTop: 8}}>
              Your account is signed in as <strong>{ROLE_LABELS[profile.role] ?? profile.role}</strong>. Use an authorized route for your scope.
            </p>
            <div style={{marginTop: 14}}>
              <button onClick={() => navigate(landing)}>Return to {navItems[0][1]}</button>
            </div>
          </section>
        )}

        {allowed && catalogue.error && (
          <p className="civic-alert-error" role="alert">
            Couldn’t load scoped monitoring data.{" "}
            <button className="secondary" onClick={() => setRevision(v => v + 1)}>Try again</button>
          </p>
        )}
        {allowed && catalogue.loading && <p role="status">Loading portal data…</p>}

        {allowed && !catalogue.loading && (
          <>
            {(pathname === "/region" || pathname === "/province" || pathname === "/admin") && (
              <OverviewMonitoring api={api} cities={cities} regions={regionList} provinces={provinceList}
                profile={profile} revision={revision} navigate={navigate} />
            )}
            {pathname === "/catalogue" && catalogue.data && <CityDirectory
              api={api} cities={cities} regions={regionList} provinces={provinceList} detailPath={overview} revision={revision} />}
            {pathname === "/map" && (
              <StaffMapSection
                cities={cities}
                regions={regionList}
                provinces={provinceList}
                scopeBadge={scopeBadge}
                overviewPath={overview}
                selectedCityId={mapCity}
                onSelectCity={setMapCity}
                api={api}
                revision={revision}
                navigate={navigate}
              />
            )}
            {pathname === "/compare" && (
              <Suspense fallback={<p role="status">Loading comparison…</p>}>
                <CityComparison api={api} cityOptions={cities.map(c => c.city)} regions={regionList} initialCityId={directoryCity} />
              </Suspense>
            )}
            {pathname === "/region/incidents" && <RegionalIncidentInbox api={api} cities={cities} revision={revision} />}
            {pathname === "/region/advisories" && <RegionalAdvisories api={api} cities={cities} revision={revision} />}
            {(pathname === "/region/requisitions" || pathname === "/province/requisitions" || pathname === "/admin/requisitions") && (
              <RequisitionsSection api={api} role={profile.role} regions={regionList} revision={revision} />
            )}
            {(pathname === "/province/incidents" || pathname === "/admin/incidents") && (
              <IncidentSummaryTable cities={cities} api={api} regions={regionList} scopeLabel={scopeBadge} revision={revision} />
            )}
            {pathname === "/admin/operations" && <Suspense fallback={<p role="status">Opening operations…</p>}>
              <Operations api={api} revision={revision} />
            </Suspense>}
            {pathname === "/admin/accounts" && (
              <SuperAdminAccounts api={api} regions={regionList} provinces={provinceList} revision={revision} />
            )}
            {pathname === "/admin/feedback" && <SuperAdminFeedback api={api} regions={regionList} revision={revision} />}
            {pathname === "/profile" && renderProfile(regionList, provinceList)}
          </>
        )}
      </main>
    </div>
  </div>;
}
