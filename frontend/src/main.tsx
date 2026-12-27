import { validateForm } from "./input-validation";
import { Component, type ReactNode, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, request, timestamp } from "./api";
import type { Profile, Province, Region, Snapshot } from "./api";

import type { CitizenNavigate } from "./citizen";
import { defaultLandingForRole, isRouteAllowedForRole, ROLE_LABELS, StatusBadge } from "./portal-routes";
import type { IncidentRecord } from "./staff";
import { AuthLayout } from "./auth-layout";
import "./style.css";
import "./citizen.css";

const CitizenDashboard = lazy(() => import("./citizen").then(m => ({default: m.CitizenDashboard})));
const StaffPortal = lazy(() => import("./staff").then(m => ({default: m.StaffPortal})));
const CoordinatePickerMap = lazy(() =>
  import("./citizen-map").then(module => ({default: module.CoordinatePickerMap}))
);

const TOKEN_KEY = "aqms_session_token";
const RETURN_PATH_KEY = "aqms_return_path";

type AlertRule = { id: number; city_id: number; threshold_aqi: number; is_active: boolean };
type AlertAttempt = { id: number; rule_id: number; aqi_value: number; status: string; attempted_at: string | null };

const ALERT_STATUS_LABELS: Record<string, string> = {
  sending: "Sending",
  sent: "Accepted by mail relay",
  failed: "Couldn’t send",
  unknown: "Delivery unknown",
  unconfigured: "Email unavailable",
};

const RATING_LABELS: [number, string][] = [
  [5, "5 — Very satisfied"],
  [4, "4 — Satisfied"],
  [3, "3 — Neutral"],
  [2, "2 — Dissatisfied"],
  [1, "1 — Very dissatisfied"],
];

function navClick(event: MouseEvent<HTMLAnchorElement>, go: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  event.preventDefault();
  go();
}

type AuthMode = "sign-in" | "create-account" | "forgot-password";

function currentAuthMode(): AuthMode {
  const path = window.location.pathname;
  if (path === "/create-account") return "create-account";
  if (path === "/forgot-password") return "forgot-password";
  return "sign-in";
}

function CodeField({id, label, value, change, focus = false}: {
  id: string; label: string; value: string; change: (value: string) => void; focus?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState("");
  function edit(raw: string) {
    setHint("");
    const digits = raw.replace(/[\s-]/g, "");
    change(/^\d{6}$/.test(digits) ? digits : raw.trim());
  }
  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).replace(/[\s-]/g, "");
      if (/^\d{6}$/.test(text)) edit(text);
      else setHint("Copy just the six digits from your email.");
    } catch {
      setHint("Paste into the code field manually or type the six digits.");
    }
    field.current?.focus();
  }
  return <div>
    <label htmlFor={id}>{label}</label>
    <div className="code-entry">
      <input id={id} name="code" ref={field} value={value} onChange={e => edit(e.target.value)}
        autoFocus={focus} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false}
        inputMode="numeric" minLength={6} maxLength={32} required placeholder="000000"
        aria-describedby={id+"-help"} />
      <button type="button" className="secondary" onClick={() => void paste()}>Paste code</button>
    </div>
    <p id={id+"-help"} className="auth-field-help" role="status">
      {hint || "Enter the six digits from your email. You have five attempts per code."}
    </p>
  </div>;
}

function PasswordRecovery({onBack, onReset}: {onBack: () => void; onReset: (email: string) => void}) {
  const [email, setEmail] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [retry, setRetry] = useRetryTimer();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const address = email.trim();
    const password = String(values.get("password") ?? "");
    if (codeRequested && password !== values.get("confirm_password")) {
      setError("The passwords don’t match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (codeRequested) {
        await request("/auth/password/reset/confirm", undefined, {
          method: "POST",
          body: JSON.stringify({email: address, code: String(values.get("code") ?? "").trim(), password}),
        });
        onReset(address);
      } else {
        await request("/auth/password/reset/request", undefined, {
          method: "POST", body: JSON.stringify({email: address}),
        });
        setCodeRequested(true);
      }
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 429) {
        setRetry(failure.retryAfter);
        setError("Too many requests. Please wait before trying again.");
        return;
      }
      setError(failure instanceof ApiError ? failure.message : "Couldn’t reach AQMS. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <AuthLayout title={codeRequested ? "Reset password" : "Forgot password"}
    description={codeRequested ? undefined : "Enter the verified email address for your AQMS account. Super Admin password resets go through the deployment operator."}>
    {codeRequested && <p className="civic-alert-ok" role="status">
      If this email belongs to a verified AQMS account, a reset code was requested. Check your inbox and spam folder.
    </p>}
    {error && <p className="civic-alert-error" role="alert">{error}</p>}
    <form onSubmitCapture={validateForm} onSubmit={event => void submit(event)}>
      <label>Email address
        <input type="email" value={email} onChange={event => setEmail(event.target.value)}
          readOnly={codeRequested} autoComplete="email" required maxLength={200} />
      </label>
      {codeRequested && <>
        <CodeField id="recovery-code" label="Reset code" value={code} change={setCode} focus />
        <div>
          <label htmlFor="recovery-password">New password</label>
          <input id="recovery-password" name="password" type="password" autoComplete="new-password"
            required minLength={12} maxLength={128} aria-describedby="recovery-password-help" />
          <p id="recovery-password-help" className="auth-field-help">Use 12 to 128 characters.</p>
        </div>
        <label>Confirm new password
          <input name="confirm_password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
        </label>
      </>}
      <button className="auth-submit" disabled={busy || retry > 0}>{retry ? `Try again in ${retry}s` : busy ? "Working…" : codeRequested ? "Reset password" : "Send reset code"}</button>
      {codeRequested && <button type="button" className="secondary auth-resend" disabled={busy}
        onClick={() => { setError(""); setCode(""); setCodeRequested(false); }}>Request another code</button>}
    </form>
    <p className="auth-switch"><a href="/sign-in" onClick={event => navClick(event, onBack)}>Back to sign in</a></p>
  </AuthLayout>;
}

function useRetryTimer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(n => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);
  return [seconds, setSeconds] as const;
}

function AuthView({signedIn}: {signedIn: (token: string) => void}) {
  const [mode, setMode] = useState<AuthMode>(currentAuthMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [retry, setRetry] = useRetryTimer();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const current = window.location.pathname + window.location.search;
    if (!["/sign-in", "/create-account", "/forgot-password", "/"].includes(window.location.pathname)) {
      sessionStorage.setItem(RETURN_PATH_KEY, current);
    }
    const onPop = () => {
      setMode(currentAuthMode());
      setShowPassword(false);
      setPassword("");
      setNotice("");
      setError("");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const title = mode === "forgot-password" ? "Forgot password" : mode === "create-account" ? "Create account" : "Sign in";
    document.title = `${title} · AQMS`;
  }, [mode]);

  function switchMode(next: AuthMode, flash = "") {
    const target = "/" + next;
    if (window.location.pathname !== target) window.history.pushState(null, "", target);
    setMode(next);
    setShowPassword(false);
    setPassword("");
    setError("");
    setNotice(flash);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "create-account") {
        await request("/auth/register", undefined, {
          method: "POST",
          body: JSON.stringify({name: name.trim(), email: email.trim(), password}),
        });
        try {
          const session = await request<{access_token: string}>("/auth/login", undefined, {
            method: "POST",
            body: JSON.stringify({email: email.trim(), password}),
          });
          sessionStorage.setItem(RETURN_PATH_KEY, "/profile?registered=1");
          signedIn(session.access_token);
        } catch {
          switchMode("sign-in", "Citizen account created. Check your inbox for a verification code, then sign in.");
        }
        return;
      }
      const session = await request<{access_token: string}>("/auth/login", undefined, {
        method: "POST",
        body: JSON.stringify({email: email.trim(), password}),
      });
      signedIn(session.access_token);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 429) {
        setRetry(failure.retryAfter);
        setError("Too many requests. Please wait before trying again.");
        return;
      }
      if (failure instanceof ApiError && failure.status === 401) {
        setError("Invalid email or password.");
      } else {
        setError(failure instanceof Error ? failure.message : "Service temporarily unavailable. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (mode === "forgot-password") return <PasswordRecovery onBack={() => switchMode("sign-in")}
    onReset={address => { setEmail(address); switchMode("sign-in", "Password updated. Sign in with your new password."); }} />;

  const registering = mode === "create-account";
  return <AuthLayout title={registering ? "Create a citizen account" : "Sign in"}
    description={registering ? "Save your cities and set air quality alerts." : "View local air quality, trends and alerts."}>
    {notice && <p className="civic-alert-ok" role="status">{notice}</p>}
    {error && <p className="civic-alert-error" role="alert">{error}</p>}
    <form onSubmitCapture={validateForm} onSubmit={e => void submit(e)}>
      {registering && (
        <label>Full name (required)
          <input name="name" value={name} onChange={e => setName(e.target.value)}
            autoComplete="name" required minLength={1} maxLength={100} />
        </label>
      )}
      <label>Email address (required)
        <input name="email" type="email" value={email} onChange={e => setEmail(e.target.value)}
          autoComplete="email" required maxLength={200} />
      </label>
      <div>
        <label htmlFor="aqms-auth-password">Password (required)</label>
        <div className="civic-password-row">
          <input id="aqms-auth-password" name="password" type={showPassword ? "text" : "password"}
            value={password} onChange={e => setPassword(e.target.value)}
            required minLength={registering ? 12 : 1} maxLength={128}
            autoComplete={registering ? "new-password" : "current-password"}
            aria-describedby={registering ? "registration-password-help" : undefined} />
          <button type="button" className="secondary" aria-controls="aqms-auth-password"
            onClick={() => setShowPassword(v => !v)}>
            {showPassword ? "Hide" : "Show"}
          </button>
        </div>
        {registering && <p id="registration-password-help" className="auth-field-help">Use 12 to 128 characters.</p>}
        {!registering && <p className="auth-forgot"><a href="/forgot-password"
          onClick={event => navClick(event, () => switchMode("forgot-password"))}>Forgot password?</a></p>}
      </div>
      <button className="auth-submit" disabled={busy || retry > 0}>{retry ? `Try again in ${retry}s` : busy ? "Working…" : registering ? "Create account" : "Sign in"}</button>
    </form>
    <p className="auth-switch">
      {registering ? <>
        Already have an account?{" "}
        <a href="/sign-in" onClick={e => navClick(e, () => switchMode("sign-in"))}>Sign in</a>
      </> : <>
        New citizen user?{" "}
        <a href="/create-account" onClick={e => navClick(e, () => switchMode("create-account"))}>Create account</a>
      </>}
    </p>
  </AuthLayout>;
}

function ProfilePage({token, profile, regions, provinces, onUpdate}: {
  token: string;
  profile: Profile;
  regions: Region[];
  provinces: Province[];
  onUpdate: (profile: Profile) => void;
}) {
  const [name, setName] = useState(profile.name);
  const [code, setCode] = useState("");
  const [challengeRequested, setChallengeRequested] = useState(false);
  const [applications, setApplications] = useState<import("./api").RoleApplicationRecord[]>([]);
  const [appRole, setAppRole] = useState<"regional_officer" | "provincial_admin">("regional_officer");
  const [appRegion, setAppRegion] = useState("");
  const [appProvince, setAppProvince] = useState("");
  const [appReason, setAppReason] = useState("");
  const [appBusy, setAppBusy] = useState(false);
  const [appError, setAppError] = useState("");
  const [appNote, setAppNote] = useState("");
  const [appVersion, setAppVersion] = useState(0);

  useEffect(() => {
    if (profile.role !== "citizen") return;
    const controller = new AbortController();
    request<import("./api").RoleApplicationRecord[]>("/role-applications", token, {signal: controller.signal})
      .then(rows => { if (!controller.signal.aborted) setApplications(rows); })
      .catch(() => { if (!controller.signal.aborted) setApplications([]); });
    return () => controller.abort();
  }, [profile.role, token, appVersion]);

  async function submitRoleApplication(event: FormEvent) {
    event.preventDefault();
    setAppBusy(true); setAppError(""); setAppNote("");
    try {
      await request<import("./api").RoleApplicationRecord>("/role-applications", token, {
        method: "POST",
        body: JSON.stringify({
          requested_role: appRole,
          region_id: appRole === "regional_officer" ? Number(appRegion) : null,
          province_id: appRole === "provincial_admin" ? Number(appProvince) : null,
          reason: appReason.trim(),
        }),
      });
      setAppReason("");
      setAppNote("Role application submitted. A Super Admin will review your request.");
      setAppVersion(v => v + 1);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : "Couldn’t submit role application.");
    } finally {
      setAppBusy(false);
    }
  }

  const hasPendingApp = applications.some(a => a.status === "pending");
  const scopeForApp = (a: import("./api").RoleApplicationRecord) => {
    if (a.requested_role === "regional_officer") {
      return regions.find(r => r.id === a.region_id)?.name ?? `Region #${a.region_id}`;
    }
    return provinces.find(p => p.id === a.province_id)?.name ?? `Province #${a.province_id}`;
  };
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => { setName(profile.name); }, [profile.name]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("registered") !== "1") return;
    if (!profile.email_verified_at) {
      setChallengeRequested(true);
      setNote("Account created. Check your inbox for your six-digit verification code to enable air quality alerts and password recovery.");
    }
    params.delete("registered");
    const nextSearch = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`);
  }, [profile.email_verified_at]);

  const scopeDescription = profile.role === "super_admin"
    ? "National supported coverage"
    : profile.role === "regional_officer"
      ? regions.find(r => r.id === profile.region_id)?.name ?? (profile.region_id ? `Region #${profile.region_id}` : "Unassigned")
      : profile.role === "provincial_admin"
        ? provinces.find(p => p.id === profile.province_id)?.name ?? (profile.province_id ? `Province #${profile.province_id}` : "Unassigned")
        : "Public citizen coverage";

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setNote(""); setError("");
    try {
      const updated = await request<Profile>("/auth/me", token, {
        method: "PATCH", body: JSON.stringify({name: name.trim()}),
      });
      onUpdate(updated);
      setName(updated.name);
      setNote("Profile saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t update profile.");
    } finally {
      setBusy(false);
    }
  }

  async function requestCode() {
    setBusy(true); setNote(""); setError("");
    try {
      const res = await request<{status: string}>("/auth/email/challenge", token, {method: "POST"});
      if (res.status === "verified") {
        const refreshed = await request<Profile>("/auth/me", token);
        onUpdate(refreshed);
        setNote("Email is already verified.");
      } else {
        setChallengeRequested(true);
        setNote("Verification email requested. Check your inbox and enter the six-digit code within 30 minutes.");
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setChallengeRequested(true);
        setError("A code was requested recently. Use the last code or try again later.");
      } else {
        setError(err instanceof Error ? err.message : "Couldn’t send verification code.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setNote(""); setError("");
    try {
      const updated = await request<Profile>("/auth/email/verify", token, {
        method: "POST", body: JSON.stringify({code: code.trim()}),
      });
      onUpdate(updated);
      setCode("");
      setNote("Email verified.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The email code is invalid or expired.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="civic-split-grid">
    <section className="citizen-panel" aria-label="Account profile">
      <h2>Account details</h2>
      {error && <p className="civic-alert-error" role="alert" style={{marginTop: 10}}>{error}</p>}
      {note && <p className="civic-alert-ok" role="status" style={{marginTop: 10}}>{note}</p>}
      <form onSubmitCapture={validateForm} onSubmit={e => void saveProfile(e)} style={{marginTop: 12}}>
        <label>Display name (required)
          <input name="name" value={name} onChange={e => setName(e.target.value)} maxLength={100} required />
        </label>
        <dl style={{display: "grid", gap: 8, margin: "4px 0"}}>
          <div><dt className="citizen-note">Email (read-only)</dt><dd>{profile.email}</dd></div>
          <div><dt className="citizen-note">Role (read-only)</dt><dd>{ROLE_LABELS[profile.role] ?? profile.role}</dd></div>
          <div><dt className="citizen-note">Geographic scope (read-only)</dt><dd>{scopeDescription}</dd></div>
        </dl>
        <button disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>
      </form>
    </section>

    <section className="citizen-panel" aria-label="Email verification">
      <h2>Email verification</h2>
      {profile.email_verified_at ? (
        <p className="civic-alert-ok" style={{marginTop: 12}}>
          <strong>Verified</strong> · Confirmed on {timestamp(profile.email_verified_at)}
        </p>
      ) : (
        <>
          <p className="citizen-note" style={{marginTop: 8}}>
            Unverified. Verify <strong>{profile.email}</strong> to receive threshold alert emails and enable password recovery. Codes expire after 30 minutes (15-minute resend cooldown).
          </p>
          <div style={{marginTop: 12}}>
            <button type="button" disabled={busy} onClick={() => void requestCode()}>
              {challengeRequested ? "Resend verification code" : "Send verification code"}
            </button>
          </div>
          <form onSubmitCapture={validateForm} onSubmit={e => void submitCode(e)} style={{marginTop: 16}}>
            <CodeField id="verify-code" label="Six-digit verification code" value={code} change={setCode} />
            <button disabled={busy || !code.trim()}>Verify email</button>
          </form>
        </>
      )}
    </section>

    {profile.role === "citizen" && (
      <section className="citizen-panel" aria-label="Apply for a staff role" style={{gridColumn: "1 / -1"}}>
        <h2>Apply for a staff role</h2>
        <p className="citizen-note" style={{marginTop: 6}}>
          Request access as a Regional Officer or Provincial Admin. Super Admin accounts are managed by the deployment operator only.
        </p>
        {appError && <p className="civic-alert-error" role="alert" style={{marginTop: 10}}>{appError}</p>}
        {appNote && <p className="civic-alert-ok" role="status" style={{marginTop: 10}}>{appNote}</p>}
        <form onSubmitCapture={validateForm} onSubmit={e => void submitRoleApplication(e)} style={{marginTop: 12}}>
          <label>Requested role (required)
            <select value={appRole} onChange={e => setAppRole(e.target.value as "regional_officer" | "provincial_admin")} disabled={hasPendingApp || appBusy}>
              <option value="regional_officer">Regional Officer (assigned region)</option>
              <option value="provincial_admin">Provincial Admin (assigned province)</option>
            </select>
          </label>
          {appRole === "regional_officer" ? (
            <label>Region (required)
              <select value={appRegion} onChange={e => setAppRegion(e.target.value)} required disabled={hasPendingApp || appBusy}>
                <option value="" disabled>Select a region</option>
                {regions.map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
              </select>
            </label>
          ) : (
            <label>Province (required)
              <select value={appProvince} onChange={e => setAppProvince(e.target.value)} required disabled={hasPendingApp || appBusy}>
                <option value="" disabled>Select a province</option>
                {provinces.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
              </select>
            </label>
          )}
          <label>Reason / justification (required)
            <textarea value={appReason} onChange={e => setAppReason(e.target.value)} rows={3} maxLength={4000} required disabled={hasPendingApp || appBusy}
              placeholder="Briefly describe your role or responsibility for this region or province." />
          </label>
          <button disabled={hasPendingApp || appBusy}>
            {hasPendingApp ? "Application pending review" : appBusy ? "Submitting…" : "Submit role application"}
          </button>
        </form>
        {applications.length > 0 && (
          <div className="civic-table-wrap" style={{marginTop: 16}}>
            <table className="civic-table">
              <caption>Your role applications</caption>
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Requested role</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Submitted</th>
                  <th scope="col">Status</th>
                  <th scope="col">Reviewer note</th>
                </tr>
              </thead>
              <tbody>
                {applications.map(a => <tr key={a.id}>
                  <td>#{a.id}</td>
                  <td>{ROLE_LABELS[a.requested_role] ?? a.requested_role}</td>
                  <td>{scopeForApp(a)}</td>
                  <td>{timestamp(a.created_at)}</td>
                  <td><StatusBadge status={a.status} /></td>
                  <td>{a.admin_remark ?? "—"}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        )}
      </section>
    )}
  </div>;
}

function CitizenAlertsPage({token, cities, profile, navigate, selectedCity}: {
  token: string;
  cities: Snapshot[];
  profile: Profile;
  navigate: CitizenNavigate;
  selectedCity?: number;
}) {
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [attempts, setAttempts] = useState<AlertAttempt[]>([]);
  const [edit, setEdit] = useState<AlertRule | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AlertRule | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const verified = Boolean(profile.email_verified_at);

  useEffect(() => {
    const controller = new AbortController();
    const init = {signal: controller.signal};
    Promise.all([
      request<AlertRule[]>("/alerts/rules", token, init),
      request<AlertAttempt[]>("/alerts/history", token, init),
    ]).then(([rulesFound, attemptsFound]) => {
      if (!controller.signal.aborted) { setRules(rulesFound); setAttempts(attemptsFound); }
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [token, revision]);

  async function perform(action: () => Promise<unknown>, message: string) {
    setBusy(true); setStatus(""); setError("");
    try { await action(); setStatus(message); setRevision(value => value + 1); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Request failed"); }
    finally { setBusy(false); }
  }

  const cityName = (id: number) => cities.find(c => c.city.id === id)?.city.name ?? `City #${id}`;

  return <div style={{display: "grid", gap: 20}}>
    <section className="citizen-panel">
      <p className="citizen-note" style={{margin: 0}}>
        Notifications require a verified email address and a PAQI Hawanama city-average reading from the last three hours above your saved AQI threshold (0-500).
      </p>
      {!verified && (
        <p className="citizen-notice" style={{marginTop: 10}}>
          <strong>Email not yet verified ({profile.email}).</strong> Saved rules activate after verification.{" "}
          <a href="/profile" onClick={e => navClick(e, () => navigate("/profile"))}>Verify email in Profile</a>
        </p>
      )}
      {error && <p className="civic-alert-error" role="alert" style={{marginTop: 10}}>{error}</p>}
      {status && <p className="civic-alert-ok" role="status" style={{marginTop: 10}}>{status}</p>}
    </section>

    <div className="civic-split-grid">
      <section className="citizen-panel" aria-label="Alert rule editor">
        <h2>{edit ? `Edit alert rule #${edit.id}` : "Create an alert rule"}</h2>
        <form onSubmitCapture={validateForm} key={edit?.id ?? `new-${selectedCity ?? ""}`} onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          void perform(async () => {
            await request(edit ? `/alerts/rules/${edit.id}` : "/alerts/rules", token, {
              method: edit ? "PATCH" : "POST",
              body: JSON.stringify({
                city_id: Number(fields.get("city")),
                threshold_aqi: Number(fields.get("threshold")),
                is_active: fields.has("active"),
              }),
            });
            setEdit(null);
            form.reset();
          }, edit ? "Alert rule updated." : "Alert rule created.");
        }} style={{marginTop: 12}}>
          <label>Monitored city (required)
            <select name="city" required defaultValue={edit?.city_id ?? selectedCity ?? ""}>
              <option value="" disabled>Select a city</option>
              {cities.map(({city}) => <option key={city.id} value={city.id}>{city.name}</option>)}
            </select>
          </label>
          <label>AQI threshold (0–500, required)
            <input name="threshold" type="number" min={0} max={500} step="any" defaultValue={edit?.threshold_aqi} required />
          </label>
          <label style={{display: "flex", alignItems: "center", gap: 8, minHeight: 40}}>
            <input name="active" type="checkbox" defaultChecked={edit?.is_active ?? true} />
            Rule enabled
          </label>
          {verified && <p className="citizen-note">Alert destination: <strong>{profile.email}</strong> (verified)</p>}
          <div className="civic-inline-actions">
            <button disabled={busy}>{edit ? "Save changes" : "Save rule"}</button>
            {edit && <button type="button" className="secondary" disabled={busy} onClick={() => setEdit(null)}>Cancel</button>}
          </div>
        </form>
      </section>

      <section className="citizen-panel" aria-label="Saved alert rules">
        <h2>Saved alert rules</h2>
        {rules.length === 0 && <p className="citizen-note" style={{marginTop: 8}}>No threshold alert rules saved yet.</p>}
        {rules.length > 0 && <div className="civic-table-wrap" style={{marginTop: 10}}>
          <table className="civic-table">
            <caption>Your AQI alert thresholds</caption>
            <thead>
              <tr>
                <th scope="col">City</th>
                <th scope="col" className="num">Threshold</th>
                <th scope="col">State</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rules.map(rule => <tr key={rule.id}>
                <td><strong>{cityName(rule.city_id)}</strong></td>
                <td className="num">AQI &gt; {rule.threshold_aqi}</td>
                <td>{rule.is_active ? "On" : "Off"}</td>
                <td>
                  <div className="civic-inline-actions">
                    <button type="button" className="secondary" disabled={busy} onClick={() => { setEdit(rule); setConfirmDelete(null); }}>Edit</button>
                    <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDelete(rule)}>Delete</button>
                  </div>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
        {confirmDelete && (
          <div className="civic-confirm-box" role="region" aria-label="Confirm rule deletion">
            <p>Delete alert rule for <strong>{cityName(confirmDelete.city_id)}</strong> (AQI &gt; {confirmDelete.threshold_aqi})?</p>
            <div className="civic-inline-actions" style={{marginTop: 8}}>
              <button disabled={busy} onClick={() => void perform(async () => {
                await request(`/alerts/rules/${confirmDelete.id}`, token, {method: "DELETE"});
                if (edit?.id === confirmDelete.id) setEdit(null);
                setConfirmDelete(null);
              }, "Alert rule deleted.")}>Confirm delete</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDelete(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>
    </div>

    <section className="citizen-panel" aria-label="Alert delivery history">
      <h2>Delivery attempt history</h2>
      {attempts.length === 0 && <p className="citizen-note" style={{marginTop: 8}}>No alert delivery attempts recorded yet.</p>}
      {attempts.length > 0 && <div className="civic-table-wrap" style={{marginTop: 10}}>
        <table className="civic-table">
          <caption>Recorded threshold evaluation & SMTP relay statuses</caption>
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col" className="num">Triggered AQI</th>
              <th scope="col">Attempted (PKT)</th>
              <th scope="col">Relay outcome</th>
            </tr>
          </thead>
          <tbody>
            {attempts.map(item => <tr key={item.id}>
              <td>Rule #{item.rule_id}</td>
              <td className="num"><strong>{item.aqi_value}</strong></td>
              <td>{item.attempted_at ? timestamp(item.attempted_at) : "Time unavailable"}</td>
              <td>{ALERT_STATUS_LABELS[item.status] ?? "Status unavailable"}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
    </section>
  </div>;
}

function CitizenReportsPage({token, cities, selectedCity, statusPage, navigate, onSignOut}: {
  statusPage: boolean;
  navigate: CitizenNavigate;
  token: string;
  cities: Snapshot[];
  selectedCity?: number;
  onSignOut: () => void;
}) {
  const [cityId, setCityId] = useState<string>(selectedCity ? String(selectedCity) : "");
  const [description, setDescription] = useState("");
  const [latInput, setLatInput] = useState("");
  const [lngInput, setLngInput] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [reports, setReports] = useState<IncidentRecord[]>([]);
  const [selectedReport, setSelectedReport] = useState<IncidentRecord | null>(null);
  const reportHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { reportHeading.current?.focus(); }, [selectedReport?.id]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!statusPage) return;
    const controller = new AbortController();
    setLoading(true);
    const qs = statusFilter === "all" ? "" : `?status=${statusFilter}`;
    request<IncidentRecord[]>(`/incidents${qs}`, token, {signal: controller.signal})
      .then(rows => {
        if (!controller.signal.aborted) {
          setReports(rows);
          setSelectedReport(prev => (prev ? rows.find(r => r.id === prev.id) ?? null : null));
        }
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) onSignOut();
        else setError(err instanceof Error ? err.message : "Couldn’t load your reports.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [statusPage, token, statusFilter, version, onSignOut]);

  const chosenCity = cities.find(c => String(c.city.id) === cityId)?.city;
  const center: [number, number] | undefined =
    chosenCity?.latitude !== null && chosenCity?.latitude !== undefined && chosenCity.longitude !== null && chosenCity.longitude !== undefined
      ? [chosenCity.latitude, chosenCity.longitude]
      : undefined;

  const parsedLat = latInput.trim() === "" ? null : Number(latInput);
  const parsedLng = lngInput.trim() === "" ? null : Number(lngInput);

  function handleCityChange(nextCityId: string) {
    setCityId(nextCityId);
    setLatInput("");
    setLngInput("");
  }

  async function submitReport(event: FormEvent) {
    event.preventDefault();
    if (parsedLat === null || parsedLng === null || !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
      setError("Provide finite decimal latitude (-90 to 90) and longitude (-180 to 180).");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const created = await request<IncidentRecord>("/incidents", token, {
        method: "POST",
        body: JSON.stringify({
          city_id: Number(cityId),
          description: description.trim(),
          latitude: parsedLat,
          longitude: parsedLng,
        }),
      });
      setDescription("");
      setLatInput("");
      setLngInput("");
      setSelectedReport(null);
      setNotice(`Incident report #${created.id} submitted with status Pending.`);
      setVersion(v => v + 1);
      navigate("/reports/status");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignOut();
      else setError(err instanceof Error ? err.message : "Couldn’t submit incident report.");
    } finally {
      setBusy(false);
    }
  }

  const cityName = (id: number) => cities.find(c => c.city.id === id)?.city.name ?? `City #${id}`;

  return <div style={{display: "grid", gap: 20}}>
    {error && <p className="civic-alert-error" role="alert">{error}</p>}
    {notice && <p className="civic-alert-ok" role="status">{notice}</p>}

    <div>
      {!statusPage ? <section className="citizen-panel" aria-label="Report a pollution incident">
        <h2>Report a pollution or smog incident</h2>
        <form onSubmitCapture={validateForm} onSubmit={e => void submitReport(e)} style={{marginTop: 12}}>
          <label>City (required)
            <select value={cityId} onChange={e => handleCityChange(e.target.value)} required>
              <option value="" disabled>Select a city</option>
              {cities.map(({city}) => <option key={city.id} value={String(city.id)}>{city.name}</option>)}
            </select>
          </label>
          <Suspense fallback={<p role="status">Loading map picker…</p>}>
            <CoordinatePickerMap
              latitude={parsedLat}
              longitude={parsedLng}
              center={center}
              cityName={chosenCity?.name}
              onPick={(lat, lng) => {
                setLatInput(String(lat));
                setLngInput(String(lng));
              }}
            />
          </Suspense>
          <div style={{display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12}}>
            <label>Latitude (−90 to 90, required)
              <input type="number" step="any" min={-90} max={90} value={latInput}
                onChange={e => setLatInput(e.target.value)} required />
            </label>
            <label>Longitude (−180 to 180, required)
              <input type="number" step="any" min={-180} max={180} value={lngInput}
                onChange={e => setLngInput(e.target.value)} required />
            </label>
          </div>
          <label>Incident description (required, max 4000 characters)
            <textarea value={description} onChange={e => setDescription(e.target.value)}
              required maxLength={4000} placeholder="Describe observed smoke, crop/waste burning, industrial emission, or visibility hazard." />
          </label>
          <button disabled={busy}>{busy ? "Submitting…" : "Submit incident"}</button>
        </form>
      </section> : <section className="citizen-panel" aria-label="Your submitted reports" aria-busy={loading}>
        <div className="citizen-section-heading">
          <h2>Your incident reports</h2>
          <button type="button" className="secondary" disabled={loading} onClick={() => setVersion(v => v + 1)}>Refresh status</button>
          <label className="citizen-range">Status
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="pending">Pending</option>
              <option value="investigating">Investigating</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
        </div>
        {loading && <p role="status">Loading your reports…</p>}
        {!loading && reports.length === 0 && <p className="citizen-note">No incident reports found for this filter.</p>}
        {reports.length > 0 && <div className="civic-table-wrap">
          <table className="civic-table">
            <caption>Reports submitted by your account</caption>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">City</th>
                <th scope="col">Submitted (PKT)</th>
                <th scope="col">Status</th>
                <th scope="col">Detail</th>
              </tr>
            </thead>
            <tbody>
              {reports.map(r => <tr key={r.id} style={selectedReport?.id === r.id ? {background: "#eceef1"} : undefined}>
                <td>#{r.id}</td>
                <td>{cityName(r.city_id)}</td>
                <td>{timestamp(r.created_at)}</td>
                <td><StatusBadge status={r.status} /></td>
                <td>{r.status === "pending" ? <details><summary>Awaiting review</summary><p>{r.description}</p><p>{r.latitude}, {r.longitude}</p></details> : <button type="button" className="secondary" onClick={() => setSelectedReport(selectedReport?.id === r.id ? null : r)}>{selectedReport?.id === r.id ? "Close" : "View"}</button>}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}

        {selectedReport && selectedReport.status !== "pending" && (
          <div style={{marginTop: 16, paddingTop: 14, borderTop: "1px solid #d4d9df"}}>
            <h3 tabIndex={-1} ref={reportHeading}>Report #{selectedReport.id} · {cityName(selectedReport.city_id)}</h3>
            <p style={{marginTop: 6}}><StatusBadge status={selectedReport.status} /></p>
            <dl style={{display: "grid", gap: 6, margin: "8px 0"}}>
              <div><dt className="citizen-note">Submitted</dt><dd>{timestamp(selectedReport.created_at)}</dd></div>
              {selectedReport.updated_at && <div><dt className="citizen-note">Last updated</dt><dd>{timestamp(selectedReport.updated_at)}</dd></div>}
              {selectedReport.latitude !== null && selectedReport.longitude !== null && (
                <div><dt className="citizen-note">Location</dt><dd>{selectedReport.latitude.toFixed(5)}, {selectedReport.longitude.toFixed(5)}</dd></div>
              )}
            </dl>
            <p style={{whiteSpace: "pre-wrap", padding: 10, background: "#f8f9fa", border: "1px solid #d4d9df", borderRadius: 4}}>
              {selectedReport.description}
            </p>
          </div>
        )}
      </section>}
    </div>
  </div>;
}

function CitizenFeedbackPage({token, regions, onSignOut}: {
  token: string;
  regions: Region[];
  onSignOut: () => void;
}) {
  const [regionId, setRegionId] = useState("");
  const [rating, setRating] = useState<number>(4);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/feedback", token, {
        method: "POST",
        body: JSON.stringify({region_id: Number(regionId), rating, comment: comment.trim()}),
      });
      setRegionId("");
      setRating(4);
      setComment("");
      setNotice("Feedback submitted.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignOut();
      else setError(err instanceof Error ? err.message : "Couldn’t submit feedback.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="citizen-panel" style={{maxWidth: 640}} aria-label="Regional response feedback">
    <h2>Rate a regional environmental response</h2>
    <p className="citizen-note" style={{marginTop: 4}}>
      Ratings are aggregated by region for national oversight while keeping your identity and comment private.
    </p>
    {error && <p className="civic-alert-error" role="alert" style={{marginTop: 10}}>{error}</p>}
    {notice && <p className="civic-alert-ok" role="status" style={{marginTop: 10}}>{notice}</p>}
    <form onSubmitCapture={validateForm} onSubmit={e => void submit(e)} style={{marginTop: 14}}>
      <label>Region (required)
        <select value={regionId} onChange={e => setRegionId(e.target.value)} required>
          <option value="" disabled>Select a region</option>
          {regions.map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
        </select>
      </label>
      <div>
        <span style={{fontWeight: 650, fontSize: ".92rem"}}>Response rating (required)</span>
        <div className="civic-radio-list" role="radiogroup" aria-label="Rating from 1 to 5">
          {RATING_LABELS.map(([val, label]) => (
            <label key={val}>
              <input type="radio" name="rating" checked={rating === val} onChange={() => setRating(val)} />
              {label}
            </label>
          ))}
        </div>
      </div>
      <label>Comment (optional, max 4000 characters)
        <textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={4000} />
      </label>
      <button disabled={busy || !regionId}>{busy ? "Submitting…" : "Send feedback"}</button>
    </form>
  </section>;
}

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
