import type { FormEvent } from "react";

export function fieldIssue(kind: string, value: string): string {
  const text = value.trim();
  switch (kind) {
    case "email": {
      const parts = text.split("@");
      const [local, domain = ""] = parts;
      const labels = domain.split(".");
      if (parts.length !== 2 || !local || local.length > 64 || /(^\.|\.$|\.\.)/.test(local)
        || labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
        || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/i.test(labels.at(-1) ?? ""))
        return "Enter a complete email address, such as name@example.com.";
      break;
    }
    case "name":
      if (!/\p{L}/u.test(text) || /[^\p{L}\p{M} .’'‐‑-]/u.test(text))
        return "Use letters, spaces, apostrophes, periods or hyphens.";
      break;
    case "new-password":
      if (!/[^\s\p{C}]/u.test(value)) return "Include a visible character in your password.";
      if (Array.from(value).length < 12) return "Use at least 12 characters.";
      break;
    case "code":
      if (!/^(?:[0-9]{6}|[A-Za-z0-9_-]{32})$/.test(value)) return "Enter the six-digit code from your email.";
      break;
    case "description":
      if (!/[\p{L}\p{N}]/u.test(text) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text))
        return "Include at least one letter or number and remove control characters.";
  }
  return "";
}

// Native required, type, length, range and step checks run before submit.
export function validateForm(event: FormEvent<HTMLFormElement>) {
  for (const field of event.currentTarget.elements) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
        || !field.willValidate || (!field.required && !field.value.trim())) continue;
    const kind = field instanceof HTMLTextAreaElement || field.name === "resource_type" ? "description"
      : field.type === "email" ? "email" : field.autocomplete === "new-password" ? "new-password" : field.name;
    const issue = fieldIssue(kind, field.value);
    if (!issue) continue;
    event.preventDefault();
    event.stopPropagation();
    field.setCustomValidity(issue);
    field.reportValidity();
    field.setCustomValidity("");
    return;
  }
}
