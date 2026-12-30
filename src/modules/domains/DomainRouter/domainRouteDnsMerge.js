function recordKey(record) {
  const type = String(record?.type || "").toUpperCase();
  const host = String(record?.host || record?.name || "").trim();
  const value = String(record?.value || "").trim();
  return `${type}|${host}|${value}`;
}

function normalizeDnsRecord(entry) {
  if (!entry || typeof entry !== "object") return null;
  const type = String(entry.type || "TXT").toUpperCase();
  const host = String(entry.host || entry.name || "").trim();
  const value = String(entry.value || "").trim();
  if (!host || !value) return null;
  return { type, host, value };
}

/** Merge provider verification TXT rows into stored dnsRecords; keep existing CNAME rows. */
function mergeUserDnsRecords(existingRecords, verificationEntries) {
  const existing = Array.isArray(existingRecords) ? existingRecords : [];
  const normalizedExisting = existing.map(normalizeDnsRecord).filter(Boolean);
  const cnameRows = normalizedExisting.filter((row) => row.type === "CNAME");
  const otherExisting = normalizedExisting.filter((row) => row.type !== "CNAME");

  const merged = [];
  const seen = new Set();

  for (const row of cnameRows) {
    const key = recordKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }

  for (const row of otherExisting) {
    const key = recordKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }

  const verification = Array.isArray(verificationEntries)
    ? verificationEntries
    : verificationEntries
      ? [verificationEntries]
      : [];

  for (const raw of verification) {
    const row = normalizeDnsRecord(raw);
    if (!row || row.type === "CNAME") continue;
    const key = recordKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }

  return merged;
}

module.exports = {
  mergeUserDnsRecords,
  normalizeDnsRecord,
  recordKey,
};