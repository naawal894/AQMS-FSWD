import { Component, lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, request } from "./api";
import type { Profile } from "./api";
import { defaultLandingForRole, isRouteAllowedForRole } from "./portal-routes";
import { AuthLayout } from "./auth-layout";
import { ProfilePage } from "./profile-page";
import { CitizenAlertsPage } from "./citizen-alerts-page";
import { CitizenReportsPage } from "./citizen-reports-page";
import { CitizenFeedbackPage } from "./citizen-feedback-page";
import { AuthView, RETURN_PATH_KEY } from "./auth-view";
import "./style.css";
import "./citizen.css";

const CitizenDashboard = lazy(() => import("./citizen").then(m => ({default: m.CitizenDashboard})));
const StaffPortal = lazy(() => import("./staff").then(m => ({default: m.StaffPortal})));

const TOKEN_KEY = "aqms_session_token";

function AuthenticatedPortal({token, onSignOut}: {token: string; onSignOut: () => void}) {
  const [profile, setProfile] = useState<Profile>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    request<Profile>("/auth/me", token, {signal: controller.signal})
      .then(value => {
        if (controller.signal.aborted) return;
        const savedReturn = sessionStorage.getItem(RETURN_PATH_KEY);
        sessionStorage.removeItem(RETURN_PATH_KEY);
        if (savedReturn) {
          const savedPathname = new URL(savedReturn, window.location.origin).pathname;
          if (isRouteAllowedForRole(value.role, savedPathname)) {
            window.history.replaceState(null, "", savedReturn);
          } else {
            window.history.replaceState(null, "", defaultLandingForRole(value.role));
          }
        } else if (
          window.location.pathname === "/" ||
          window.location.pathname === "/sign-in" ||
          window.location.pathname === "/create-account" ||
          window.location.pathname === "/forgot-password"
        ) {
          window.history.replaceState(null, "", defaultLandingForRole(value.role));
        }
        setProfile(value);
      })
      .catch(failure => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) onSignOut();
        else setError(true);
      });
    return () => controller.abort();
  }, [token, attempt, onSignOut]);

  if (error) return <AuthLayout title="Session unavailable">
    <p className="civic-alert-error" role="alert">Couldn’t verify your account session.</p>
    <div className="civic-inline-actions auth-session-actions">
      <button type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button>
      <button type="button" className="secondary" onClick={onSignOut}>Sign out</button>
    </div>
  </AuthLayout>;

  if (!profile) return <AuthLayout title="Account session">
    <p className="auth-description" role="status">Verifying your account…</p>
  </AuthLayout>;

  if (profile.role !== "citizen") {
    return <StaffPortal
      token={token}
      profile={profile}
      onSignOut={onSignOut}
      renderProfile={(regions, provinces) => (
        <ProfilePage token={token} profile={profile} regions={regions} provinces={provinces} onUpdate={setProfile} />
      )}
    />;
  }

  return <CitizenDashboard
    token={token}
    profile={profile}
    onSignOut={onSignOut}
    renderPage={(page, cities, regions, provinces, navigate, selectedCity) => {
      if (page === "alerts") {
        return <CitizenAlertsPage key={selectedCity} token={token} cities={cities}
          profile={profile} navigate={navigate} selectedCity={selectedCity} />;
      }
      if (page === "profile") {
        return <ProfilePage token={token} profile={profile} regions={regions} provinces={provinces} onUpdate={setProfile} />;
      }
      if (page === "reports" || page === "reports/status") {
        return <CitizenReportsPage statusPage={page === "reports/status"} navigate={navigate} token={token} cities={cities}
          selectedCity={selectedCity} onSignOut={onSignOut} />;
      }
      return <CitizenFeedbackPage token={token} regions={regions} onSignOut={onSignOut} />;
    }}
  />;
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) ?? "");

  const handleSignIn = useCallback((nextToken: string) => {
    sessionStorage.setItem(TOKEN_KEY, nextToken);
    setToken(nextToken);
  }, []);

  const signOut = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
    if (window.location.pathname !== "/sign-in" && window.location.pathname !== "/create-account") {
      window.history.pushState(null, "", "/sign-in");
    }
  }, []);

  return token
    ? <AuthenticatedPortal key={token} token={token} onSignOut={signOut} />
    : <AuthView signedIn={handleSignIn} />;
}

class PortalBoundary extends Component<{children: ReactNode}> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="citizen-panel" role="alert">
      <h1>Couldn’t open this view</h1>
      <p>Check your connection and reload to get the latest version.</p>
      <button onClick={() => window.location.reload()}>Reload AQMS</button>
    </main>;
  }
}

createRoot(document.getElementById("root")!).render(
  <PortalBoundary><Suspense fallback={<p role="status">Opening your workspace…</p>}><App /></Suspense></PortalBoundary>
);
