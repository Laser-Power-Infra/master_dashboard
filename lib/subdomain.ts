// Outside-office hostname validation (e.g. "exim.gmdalui.co.in").
// Kept dependency-free so both server routes and "use client" components can import it,
// same as lib/repo-url.ts.
// shortcut: syntax check only (no DNS lookup) and ASCII hostnames only; paste punycode (xn--) for IDNs.

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * Normalizes user input into a lowercase hostname, or null when empty or not a proper domain.
 * Accepts "exim.example.com", "https://exim.example.com/" and "EXIM.example.com.".
 * Rejects IPs, single-label names ("localhost"), ports, paths, credentials and bad characters.
 */
export function normalizeSubdomain(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let value = String(raw).trim().toLowerCase();
  if (!value || value === "null") return null;

  value = value.replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/\.$/, "");
  if (!value || value.length > 253) return null;

  const labels = value.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (!TLD.test(labels[labels.length - 1])) return null;

  return value;
}

/** HTTPS link for a stored hostname, or null when unset/invalid. */
export function subdomainUrl(raw: string | null | undefined): string | null {
  const host = normalizeSubdomain(raw);
  return host ? `https://${host}` : null;
}
