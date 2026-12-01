const { getMainDomain } = require("../../shared/config/mainDomain");

const API_BASE = "https://api.cloudflare.com/client/v4";

class CloudflareAPIError extends Error {
  constructor(message, { statusCode, code, body } = {}) {
    super(message);
    this.name = "CloudflareAPIError";
    this.statusCode = statusCode;
    this.code = code;
    this.body = body;
  }
}

function normalizeHostname(domain) {
  return String(domain || "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .trim()
    .toLowerCase();
}

function requireCloudflareEnv() {
  if (!process.env.CLOUDFLARE_API_TOKEN) {
    throw new Error("CLOUDFLARE_API_TOKEN environment variable is required");
  }
  if (!process.env.CLOUDFLARE_ZONE_ID) {
    throw new Error("CLOUDFLARE_ZONE_ID environment variable is required");
  }
  if (!process.env.CF_SAAS_FALLBACK_ORIGIN) {
    throw new Error("CF_SAAS_FALLBACK_ORIGIN environment variable is required");
  }
}

function customerCnameTarget() {
  return String(process.env.CF_SAAS_CUSTOMER_CNAME_TARGET || "customers.findvirtual.me")
    .trim()
    .toLowerCase();
}

function isApexDomain(domain) {
  const parts = domain.split(".").filter(Boolean);
  return parts.length === 2;
}

function hostnamesForDomain(domain) {
  const apex = normalizeHostname(domain);
  if (!apex) return [];
  const hosts = [apex];
  if (isApexDomain(apex)) {
    hosts.push(`www.${apex}`);
  }
  return [...new Set(hosts)];
}

function cnameHostForDomain(domain) {
  const apex = normalizeHostname(domain);
  if (isApexDomain(apex)) {
    return `www.${apex}`;
  }
  return apex;
}

async function cloudflareRequest(method, path, body) {
  requireCloudflareEnv();
  const zoneId = process.env.CLOUDFLARE_ZONE_ID;
  const url = `${API_BASE}${path}`;
  const headers = {
    Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
    "Content-Type": "application/json",
  };
  const response = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) {
    const message =
      payload.errors?.[0]?.message ||
      payload.errors?.[0]?.error_chain?.[0]?.message ||
      `Cloudflare API request failed (${response.status})`;
    throw new CloudflareAPIError(message, {
      statusCode: response.status,
      code: payload.errors?.[0]?.code,
      body: payload,
    });
  }
  return payload.result;
}

async function findCustomHostname(hostname) {
  const zoneId = process.env.CLOUDFLARE_ZONE_ID;
  const list = await cloudflareRequest(
    "GET",
    `/zones/${zoneId}/custom_hostnames?hostname=${encodeURIComponent(hostname)}`
  );
  return Array.isArray(list) ? list[0] : null;
}

function txtRecordsFromHostnameResult(result) {
  const records = [];
  const ownership = result?.ownership_verification;
  if (ownership?.name && ownership?.value) {
    records.push({
      type: (ownership.type || "TXT").toUpperCase(),
      host: ownership.name,
      value: ownership.value,
    });
  }
  const validationRecords = result?.ssl?.validation_records || [];
  for (const entry of validationRecords) {
    if (!entry) continue;
    records.push({
      type: (entry.txt_name ? "TXT" : entry.type || "TXT").toUpperCase(),
      host: entry.txt_name || entry.name || entry.cname || "",
      value: entry.txt_value || entry.value || entry.cname_target || "",
    });
  }
  return records.filter((r) => r.host && r.value);
}

function buildCustomerRecords(domain) {
  const apex = normalizeHostname(domain);
  const cnameTarget = customerCnameTarget();
  const cnameHost = cnameHostForDomain(apex);
  const records = [
    {
      type: "CNAME",
      host: cnameHost,
      value: cnameTarget,
    },
  ];
  const apexGuidance = isApexDomain(apex)
    ? {
        apex: apex,
        preferred: "Use CNAME flattening or an ALIAS/ANAME record at your DNS provider where supported.",
        fallback: `Otherwise redirect ${apex} to https://${cnameHost} and only publish the CNAME on www.`,
        redirectWwwTo: cnameHost,
        platformCname: getMainDomain(),
      }
    : {
        apex: null,
        note: `Point ${cnameHost} to ${cnameTarget}.`,
      };
  return { records, apexGuidance };
}

function mapHostnameState(result) {
  const hostnameStatus = String(result?.status || "pending").toLowerCase();
  const sslStatus = String(result?.ssl?.status || "pending").toLowerCase();
  const validationErrors = [
    ...(result?.verification_errors || []),
    ...(result?.ssl?.validation_errors || []).map((e) =>
      typeof e === "string" ? e : e?.message || JSON.stringify(e)
    ),
  ].filter(Boolean);

  let status = "pending";
  let verified = false;
  let reason = null;

  if (hostnameStatus === "active" && (sslStatus === "active" || sslStatus === "issued")) {
    status = "active";
    verified = true;
  } else if (
    hostnameStatus === "blocked" ||
    hostnameStatus === "deleted" ||
    sslStatus === "failed" ||
    sslStatus === "expired"
  ) {
    status = "failed";
    verified = false;
    reason = validationErrors[0] || `hostname=${hostnameStatus}, ssl=${sslStatus}`;
  } else {
    status = "pending";
    verified = false;
    reason = validationErrors[0] || `hostname=${hostnameStatus}, ssl=${sslStatus}`;
  }

  const verification = txtRecordsFromHostnameResult(result);

  return {
    verified,
    status,
    reason,
    verification,
    hostname: result?.hostname,
    customHostnameId: result?.id,
    hostnameStatus,
    sslStatus,
  };
}

async function addDomain(domain) {
  requireCloudflareEnv();
  const zoneId = process.env.CLOUDFLARE_ZONE_ID;
  const origin = process.env.CF_SAAS_FALLBACK_ORIGIN;
  const hosts = hostnamesForDomain(domain);
  const results = [];
  const allRecords = [];
  const { records: baseRecords, apexGuidance } = buildCustomerRecords(domain);
  allRecords.push(...baseRecords);

  for (const hostname of hosts) {
    try {
      const created = await cloudflareRequest("POST", `/zones/${zoneId}/custom_hostnames`, {
        hostname,
        ssl: { method: "http", type: "dv" },
        custom_origin_server: origin,
      });
      results.push(created);
      allRecords.push(...txtRecordsFromHostnameResult(created));
    } catch (err) {
      if (err instanceof CloudflareAPIError && /already exists/i.test(err.message)) {
        const existing = await findCustomHostname(hostname);
        if (existing) {
          results.push(existing);
          allRecords.push(...txtRecordsFromHostnameResult(existing));
          continue;
        }
      }
      throw err;
    }
  }

  const mapped = results.map(mapHostnameState);
  const verified = mapped.every((entry) => entry.verified);

  return {
    provider: "cloudflare",
    domains: mapped.map((entry) => ({
      domain: entry.hostname,
      verified: entry.verified,
      verification: entry.verification,
      status: entry.status,
      reason: entry.reason,
    })),
    verified,
    verification: mapped.flatMap((entry) => entry.verification),
    records: dedupeRecords(allRecords),
    apexGuidance,
    customHostnames: results.map((row) => ({ id: row.id, hostname: row.hostname })),
  };
}

function dedupeRecords(records) {
  const seen = new Set();
  return records.filter((record) => {
    const key = `${record.type}|${record.host}|${record.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function getDomainStatus(domain) {
  const hostname = normalizeHostname(domain);
  const row = await findCustomHostname(hostname);
  if (!row) {
    return {
      verified: false,
      status: "failed",
      reason: "Custom hostname not found",
      verification: [],
    };
  }
  return mapHostnameState(row);
}

async function refreshCustomHostname(hostname) {
  const zoneId = process.env.CLOUDFLARE_ZONE_ID;
  const row = await findCustomHostname(hostname);
  if (!row?.id) {
    throw new CloudflareAPIError("Custom hostname not found", { statusCode: 404 });
  }
  const refreshed = await cloudflareRequest("PATCH", `/zones/${zoneId}/custom_hostnames/${row.id}`, {
    ssl: { method: "http", type: "dv" },
  });
  return mapHostnameState(refreshed);
}

async function verifyDomain(domain) {
  try {
    const hostname = normalizeHostname(domain);
    let status = await getDomainStatus(hostname);
    if (!status.verified) {
      status = await refreshCustomHostname(hostname);
    }
    return status;
  } catch (error) {
    throw new CloudflareAPIError(error.message || "Failed to verify domain", {
      statusCode: error.statusCode,
      body: error.body,
    });
  }
}

async function removeDomain(domain) {
  const zoneId = process.env.CLOUDFLARE_ZONE_ID;
  const hosts = hostnamesForDomain(domain);
  for (const hostname of hosts) {
    const row = await findCustomHostname(hostname);
    if (!row?.id) continue;
    await cloudflareRequest("DELETE", `/zones/${zoneId}/custom_hostnames/${row.id}`);
  }
  return { success: true };
}

async function getDomainConfig(_domain) {
  return {
    misconfigured: false,
    configuredBy: "cloudflare_saas",
    customerCnameTarget: customerCnameTarget(),
    fallbackOrigin: process.env.CF_SAAS_FALLBACK_ORIGIN || null,
  };
}

module.exports = {
  name: "cloudflare",
  addDomain,
  verifyDomain,
  removeDomain,
  getDomainStatus,
  getDomainConfig,
  refreshCustomHostname,
  normalizeHostname,
  buildCustomerRecords,
  CloudflareAPIError,
};