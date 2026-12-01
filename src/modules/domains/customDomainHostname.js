const net = require("net");
const { platformBaseHost } = require("../../shared/utils/platformSubdomain");
const { getMainDomain } = require("../../shared/config/mainDomain");

const HOSTNAME_LABEL = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)$/i;

function platformHostsToReject() {
  const hosts = new Set(
    [
      platformBaseHost(),
      getMainDomain(),
      "findvirtualme.com",
      "www.findvirtualme.com",
      "www.findvirtual.me",
    ]
      .map((h) => String(h || "").trim().toLowerCase())
      .filter(Boolean)
  );
  return hosts;
}

function isReservedPlatformHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  const bases = platformHostsToReject();
  for (const base of bases) {
    if (h === base || h.endsWith(`.${base}`)) return true;
  }
  if (h === "railway.app" || h.endsWith(".railway.app")) return true;
  if (h.endsWith(".up.railway.app")) return true;
  if (h === "vercel.app" || h.endsWith(".vercel.app")) return true;
  return false;
}

/**
 * @returns {{ ok: true, hostname: string } | { ok: false, error: string, status: number }}
 */
function validateCustomDomainHostname(input) {
  if (input == null || input === "") {
    return { ok: false, error: "Domain is required", status: 400 };
  }

  let raw = Array.isArray(input) ? input.join("") : String(input);
  raw = raw.trim();
  if (!raw) {
    return { ok: false, error: "Domain is required", status: 400 };
  }

  if (raw.includes("*")) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || raw.includes("://")) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }
  if (raw.includes("/") || raw.includes("?") || raw.includes("#")) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }
  if (raw.includes("@")) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }

  let host = raw.replace(/^\[|\]$/g, "").toLowerCase();

  const ipv6Bare = host.includes(":") && !/^\d+$/.test(host.split(":").pop());
  if (ipv6Bare && net.isIP(host) === 6) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }

  const portMatch = host.match(/:(\d+)$/);
  if (portMatch) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }

  host = host.replace(/\.$/, "");

  if (net.isIP(host) === 4 || net.isIP(host) === 6) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }

  if (host.includes("..")) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }

  const labels = host.split(".");
  if (labels.length < 2 || labels.some((label) => !label)) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }
  if (host.length > 253) {
    return { ok: false, error: "Invalid domain format", status: 400 };
  }
  for (const label of labels) {
    if (!HOSTNAME_LABEL.test(label)) {
      return { ok: false, error: "Invalid domain format", status: 400 };
    }
  }

  if (isReservedPlatformHost(host)) {
    return { ok: false, error: "Domain is not allowed", status: 400 };
  }

  return { ok: true, hostname: host };
}

module.exports = {
  validateCustomDomainHostname,
  isReservedPlatformHost,
  platformHostsToReject,
};