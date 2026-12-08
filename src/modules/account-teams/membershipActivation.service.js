/** @deprecated Invites require explicit token acceptance — see accountInvite.service.js */
async function activateInvitedMembershipsForUser() {
  return { activated: 0 };
}

module.exports = {
  activateInvitedMembershipsForUser,
};