const express = require("express");
const auth = require("../../shared/middleware/auth");
const { sharedAdminApiGate, sharedAdminCustomersModuleGate } = require("./sharedAdminApi.gate");
const ctrl = require("./usersRoles.controller");
const customersCtrl = require("./customers.controller");
const {
  validateOrgIdParam,
  validateMemberIdParam,
  validateInviteIdParam,
  validateCustomerIdParam,
} = require("./validateOrgParams.middleware");

const router = express.Router();
const orgsRouter = express.Router({ mergeParams: true });

orgsRouter.use(sharedAdminApiGate, auth);

orgsRouter.get("/:orgId", validateOrgIdParam, ctrl.getOrg);
orgsRouter.patch("/:orgId", validateOrgIdParam, ctrl.updateOrg);
orgsRouter.get("/:orgId/me/permissions", validateOrgIdParam, ctrl.getMyPermissions);
orgsRouter.get("/:orgId/invites", validateOrgIdParam, ctrl.listInvites);
orgsRouter.post("/:orgId/invites", validateOrgIdParam, ctrl.createInvite);
orgsRouter.delete(
  "/:orgId/invites/:inviteId",
  validateOrgIdParam,
  validateInviteIdParam,
  ctrl.revokeInvite
);
orgsRouter.get("/:orgId/members", validateOrgIdParam, ctrl.listMembers);
orgsRouter.post("/:orgId/members", validateOrgIdParam, ctrl.createMember);
orgsRouter.patch(
  "/:orgId/members/:memberId",
  validateOrgIdParam,
  validateMemberIdParam,
  ctrl.updateMember
);
orgsRouter.delete(
  "/:orgId/members/:memberId",
  validateOrgIdParam,
  validateMemberIdParam,
  ctrl.deleteMember
);
orgsRouter.get("/:orgId/roles", validateOrgIdParam, ctrl.listRoles);

orgsRouter.get(
  "/:orgId/customers",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  customersCtrl.listCustomers
);
orgsRouter.post(
  "/:orgId/customers/search",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  customersCtrl.searchCustomers
);
orgsRouter.post(
  "/:orgId/customers",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  customersCtrl.createCustomer
);
orgsRouter.get(
  "/:orgId/customers/:customerId",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  validateCustomerIdParam,
  customersCtrl.getCustomer
);
orgsRouter.patch(
  "/:orgId/customers/:customerId",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  validateCustomerIdParam,
  customersCtrl.updateCustomer
);
orgsRouter.delete(
  "/:orgId/customers/:customerId",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  validateCustomerIdParam,
  customersCtrl.deleteCustomer
);

router.use("/orgs", orgsRouter);

module.exports = router;