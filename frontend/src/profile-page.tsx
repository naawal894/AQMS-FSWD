import { validateForm } from "./input-validation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, request, timestamp } from "./api";
import type { Profile, Province, Region } from "./api";
import { ROLE_LABELS } from "./portal-routes";
import { CodeField } from "./auth-fields";
import { ProfileRoleApplications } from "./profile-role-applications";

export function ProfilePage({token, profile, regions, provinces, onUpdate}: {
  token: string;
  profile: Profile;
  regions: Region[];
  provinces: Province[];
  onUpdate: (profile: Profile) => void;
}) {
  const [name, setName] = useState(profile.name);
  const [code, setCode] = useState("");
  const [challengeRequested, setChallengeRequested] = useState(false);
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

    <ProfileRoleApplications token={token} profile={profile} regions={regions} provinces={provinces} />
  </div>;
}
