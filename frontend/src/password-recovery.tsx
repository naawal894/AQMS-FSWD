import { validateForm } from "./input-validation";
import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError, request } from "./api";
import { AuthLayout } from "./auth-layout";
import { useRetryTimer, CodeField } from "./auth-fields";
import { navClick } from "./portal-links";

export function PasswordRecovery({onBack, onReset}: {onBack: () => void; onReset: (email: string) => void}) {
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
