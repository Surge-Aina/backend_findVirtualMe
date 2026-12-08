const express = require("express");
const auth = require("../../shared/middleware/auth");
const { sharedAdminApiGate } = require("./sharedAdminApi.gate");
const ctrl = require("./usersRoles.controller");
const {
  validateOrgIdParam,
  validateMemberIdParam,
  validateInviteIdParam,
} = require("./validateOrgParams.middleware");

const router = express.Router();

router.use(sharedAdminApiGate, auth);

router.get("/orgs/:orgId", validateOrgIdParam, ctrl.getOrg);
router.patch("/orgs/:orgId", validateOrgIdParam, ctrl.updateOrg);
router.get("/orgs/:orgId/me/permissions", validateOrgIdParam, ctrl.getMyPermissions);
router.get("/orgs/:orgId/invites", validateOrgIdParam, ctrl.listInvites);
router.post("/orgs/:orgId/invites", validateOrgIdParam, ctrl.createInvite);
router.delete(
  "/orgs/:orgId/invites/:inviteId",
  validateOrgIdParam,
  validateInviteIdParam,
  ctrl.revokeInvite
);
router.get("/orgs/:orgId/members", validateOrgIdParam, ctrl.listMembers);
router.post("/orgs/:orgId/members", validateOrgIdParam, ctrl.createMember);
router.patch(
  "/orgs/:orgId/members/:memberId",
  validateOrgIdParam,
  validateMemberIdParam,
  ctrl.updateMember
);
router.delete(
  "/orgs/:orgId/members/:memberId",
  validateOrgIdParam,
  validateMemberIdParam,
  ctrl.deleteMember
);
router.get("/orgs/:orgId/roles", validateOrgIdParam, ctrl.listRoles);

module.exports = router;