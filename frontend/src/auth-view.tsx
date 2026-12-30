import { validateForm } from "./input-validation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, request } from "./api";
import { AuthLayout } from "./auth-layout";
import { useRetryTimer } from "./auth-fields";
import { PasswordRecovery } from "./password-recovery";
import { navClick } from "./portal-links";

export const RETURN_PATH_KEY = "aqms_return_path";

type AuthMode = "sign-in" | "create-account" | "forgot-password";

function currentAuthMode(): AuthMode {
  const path = window.location.pathname;
  if (path === "/create-account") return "create-account";
  if (path === "/forgot-password") return "forgot-password";
  return "sign-in";
}

export function AuthView({signedIn}: {signedIn: (token: string) => void}) {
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
