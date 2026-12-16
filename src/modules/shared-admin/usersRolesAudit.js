const SharedAdminMemberAuditEvent = require("./models/SharedAdminMemberAuditEvent");

async function appendMemberAudit(orgId, entry) {
  await SharedAdminMemberAuditEvent.create({
    org: orgId,
    action: entry.action,
    actorUserId: entry.actorUserId || null,
    targetMemberId: entry.targetMemberId || null,
    meta: entry.meta || {},
  });
}

function formatAuditEntry(row) {
  return {
    id: String(row._id),
    action: row.action,
    actorUserId: row.actorUserId ? String(row.actorUserId) : null,
    targetMemberId: row.targetMemberId ? String(row.targetMemberId) : null,
    meta: row.meta || {},
    createdAt: row.createdAt,
  };
}

module.exports = {
  appendMemberAudit,
  formatAuditEntry,
};