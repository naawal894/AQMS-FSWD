import { useEffect, useRef, useState } from "react";

export function CodeField({id, label, value, change, focus = false}: {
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

export function useRetryTimer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(n => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);
  return [seconds, setSeconds] as const;
}
