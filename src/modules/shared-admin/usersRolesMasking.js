function maskEmail(email) {
  const raw = String(email || "").trim();
  if (!raw || !raw.includes("@")) return "***";
  const [local, domain] = raw.split("@");
  const head = local.length <= 1 ? "*" : `${local[0]}***`;
  return `${head}@${domain}`;
}

function maskPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 4) return "***";
  return `***${digits.slice(-4)}`;
}

module.exports = {
  maskEmail,
  maskPhone,
};