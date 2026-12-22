const SharedAdminOrder = require("./models/SharedAdminOrder");
const SharedAdminOrderNumberSequence = require("./models/SharedAdminOrderNumberSequence");

function parseOrderNumberSeq(orderNumber) {
  if (!orderNumber) return null;
  const tail = parseInt(String(orderNumber).replace(/\D/g, ""), 10);
  return Number.isFinite(tail) ? tail : null;
}

async function computeMaxOrderNumberSeq(orgId) {
  const rows = await SharedAdminOrder.find({ org: orgId }).select("orderNumber").lean();
  let max = 1000;
  for (const row of rows) {
    const parsed = parseOrderNumberSeq(row.orderNumber);
    if (parsed != null && parsed > max) max = parsed;
  }
  return max;
}

async function ensureSequenceDoc(orgId) {
  const existing = await SharedAdminOrderNumberSequence.findOne({ org: orgId }).lean();
  if (existing) return;
  const maxSeq = await computeMaxOrderNumberSeq(orgId);
  try {
    await SharedAdminOrderNumberSequence.create({ org: orgId, seq: maxSeq });
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
}

/** Atomically allocate the next order number string for an org. */
async function allocateOrderNumber(orgId) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await ensureSequenceDoc(orgId);
    const doc = await SharedAdminOrderNumberSequence.findOneAndUpdate(
      { org: orgId },
      { $inc: { seq: 1 } },
      { new: true }
    );
    if (doc?.seq != null) return String(doc.seq);
  }
  const err = new Error("Could not allocate order number");
  err.status = 500;
  err.code = "internal_error";
  throw err;
}

module.exports = {
  allocateOrderNumber,
  parseOrderNumberSeq,
};