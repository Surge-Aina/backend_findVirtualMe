const SharedAdminMemberAuditEvent = require("./models/SharedAdminMemberAuditEvent");

async function appendMemberAudit(orgId, entry) {
  await SharedAdminMemberAuditEvent.create({
    org: orgId,
    action: entry.action,
    actorUserId: entry.actorUserId || null,
    memberId: entry.memberId || null,
    inviteId: entry.inviteId || null,
    targetUserId: entry.targetUserId || null,
    fromRole: entry.fromRole ?? null,
    toRole: entry.toRole ?? null,
  });
}

function formatAuditEntry(row) {
  return {
    id: String(row._id),
    action: row.action,
    actorUserId: row.actorUserId ? String(row.actorUserId) : null,
    targetUserId: row.targetUserId ? String(row.targetUserId) : null,
    memberId: row.memberId ? String(row.memberId) : null,
    inviteId: row.inviteId ? String(row.inviteId) : null,
    fromRole: row.fromRole ?? null,
    toRole: row.toRole ?? null,
    occurredAt: row.createdAt,
  };
}

module.exports = {
  appendMemberAudit,
  formatAuditEntry,
};