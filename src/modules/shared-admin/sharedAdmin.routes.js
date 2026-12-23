const express = require("express");
const auth = require("../../shared/middleware/auth");
const {
  sharedAdminApiGate,
  sharedAdminCustomersModuleGate,
  sharedAdminOrdersModuleGate,
  sharedAdminAccountingModuleGate,
  sharedAdminIntegrationsModuleGate,
} = require("./sharedAdminApi.gate");
const ctrl = require("./usersRoles.controller");
const customersCtrl = require("./customers.controller");
const ordersCtrl = require("./orders.controller");
const accountingCtrl = require("./accounting.controller");
const integrationsCtrl = require("./integrations.controller");
const {
  validateOrgIdParam,
  validateMemberIdParam,
  validateInviteIdParam,
  validateCustomerIdParam,
  validateOrderIdParam,
  validatePaymentIdParam,
  validateIntegrationIdParam,
  validateAppIdParam,
  validatePartnerKeyIdParam,
  validateWebhookEndpointIdParam,
  validateWebhookDeliveryIdParam,
} = require("./validateOrgParams.middleware");

const router = express.Router();
const orgsRouter = express.Router({ mergeParams: true });

router.post("/invites/accept", auth, sharedAdminApiGate, ctrl.acceptInvite);

orgsRouter.use(auth, sharedAdminApiGate);

orgsRouter.get("/:orgId", validateOrgIdParam, ctrl.getOrg);
orgsRouter.patch("/:orgId", validateOrgIdParam, ctrl.updateOrg);
orgsRouter.get("/:orgId/me/permissions", validateOrgIdParam, ctrl.getMyPermissions);
orgsRouter.get("/:orgId/invites", validateOrgIdParam, ctrl.listInvites);
orgsRouter.post("/:orgId/invites", validateOrgIdParam, ctrl.createInvite);
orgsRouter.patch(
  "/:orgId/invites/:inviteId",
  validateOrgIdParam,
  validateInviteIdParam,
  ctrl.updateInvite
);
orgsRouter.post(
  "/:orgId/invites/:inviteId/regenerate",
  validateOrgIdParam,
  validateInviteIdParam,
  ctrl.regenerateInvite
);
orgsRouter.delete(
  "/:orgId/invites/:inviteId",
  validateOrgIdParam,
  validateInviteIdParam,
  ctrl.revokeInvite
);
orgsRouter.get("/:orgId/members", validateOrgIdParam, ctrl.listMembers);
orgsRouter.get(
  "/:orgId/members/audit",
  validateOrgIdParam,
  ctrl.listMembersAudit
);
orgsRouter.get(
  "/:orgId/members/:memberId",
  validateOrgIdParam,
  validateMemberIdParam,
  ctrl.getMember
);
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
orgsRouter.post(
  "/:orgId/customers/:customerId/archive",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  validateCustomerIdParam,
  customersCtrl.archiveCustomer
);
orgsRouter.post(
  "/:orgId/customers/:customerId/unarchive",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  validateCustomerIdParam,
  customersCtrl.unarchiveCustomer
);
orgsRouter.delete(
  "/:orgId/customers/:customerId",
  sharedAdminCustomersModuleGate,
  validateOrgIdParam,
  validateCustomerIdParam,
  customersCtrl.deleteCustomer
);

orgsRouter.get(
  "/:orgId/orders",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  ordersCtrl.listOrders
);
orgsRouter.post(
  "/:orgId/orders",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  ordersCtrl.createOrder
);
orgsRouter.post(
  "/:orgId/orders/search",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  ordersCtrl.searchOrders
);
orgsRouter.get(
  "/:orgId/orders/:orderId",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.getOrder
);
orgsRouter.post(
  "/:orgId/orders/:orderId/complete",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.completeOrder
);
orgsRouter.patch(
  "/:orgId/orders/:orderId",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.updateOrderStatus
);
orgsRouter.post(
  "/:orgId/orders/:orderId/cancel",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.cancelOrder
);
orgsRouter.get(
  "/:orgId/orders/:orderId/notes",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.listOrderNotes
);
orgsRouter.post(
  "/:orgId/orders/:orderId/notes",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.createOrderNote
);
orgsRouter.get(
  "/:orgId/orders/:orderId/payments",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.listOrderPayments
);
orgsRouter.post(
  "/:orgId/orders/:orderId/payments",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  ordersCtrl.createOrderPayment
);
orgsRouter.post(
  "/:orgId/orders/:orderId/payments/:paymentId/void",
  sharedAdminOrdersModuleGate,
  validateOrgIdParam,
  validateOrderIdParam,
  validatePaymentIdParam,
  ordersCtrl.voidOrderPayment
);

const {
  sharedAdminAccountingV2Gate,
} = require("./sharedAdminAccountingV2.gate");
const accountingGate = [sharedAdminAccountingModuleGate, validateOrgIdParam];
const accountingV2Gate = [
  sharedAdminAccountingModuleGate,
  sharedAdminAccountingV2Gate,
  validateOrgIdParam,
];
const integrationsGate = [sharedAdminIntegrationsModuleGate, validateOrgIdParam];

orgsRouter.get("/:orgId/integrations", ...integrationsGate, integrationsCtrl.listIntegrations);
orgsRouter.post("/:orgId/integrations", ...integrationsGate, integrationsCtrl.createIntegration);
orgsRouter.get(
  "/:orgId/integrations/:integrationId",
  ...integrationsGate,
  validateIntegrationIdParam,
  integrationsCtrl.getIntegration
);
orgsRouter.post(
  "/:orgId/integrations/:integrationId/test",
  ...integrationsGate,
  validateIntegrationIdParam,
  integrationsCtrl.testIntegration
);
orgsRouter.post(
  "/:orgId/integrations/:integrationId/disconnect",
  ...integrationsGate,
  validateIntegrationIdParam,
  integrationsCtrl.disconnectIntegration
);
orgsRouter.post(
  "/:orgId/integrations/:integrationId/rotate",
  ...integrationsGate,
  validateIntegrationIdParam,
  integrationsCtrl.rotateIntegration
);
orgsRouter.get(
  "/:orgId/integrations/:integrationId/links",
  ...integrationsGate,
  validateIntegrationIdParam,
  integrationsCtrl.listIntegrationLinks
);
orgsRouter.put(
  "/:orgId/integrations/:integrationId/links/:appId",
  ...integrationsGate,
  validateIntegrationIdParam,
  validateAppIdParam,
  integrationsCtrl.upsertIntegrationLink
);
orgsRouter.delete(
  "/:orgId/integrations/:integrationId/links/:appId",
  ...integrationsGate,
  validateIntegrationIdParam,
  validateAppIdParam,
  integrationsCtrl.deleteIntegrationLink
);
orgsRouter.get("/:orgId/partner-keys", ...integrationsGate, integrationsCtrl.listPartnerKeys);
orgsRouter.post("/:orgId/partner-keys", ...integrationsGate, integrationsCtrl.createPartnerKey);
orgsRouter.get(
  "/:orgId/partner-keys/:keyId",
  ...integrationsGate,
  validatePartnerKeyIdParam,
  integrationsCtrl.getPartnerKey
);
orgsRouter.delete(
  "/:orgId/partner-keys/:keyId",
  ...integrationsGate,
  validatePartnerKeyIdParam,
  integrationsCtrl.revokePartnerKey
);
orgsRouter.get(
  "/:orgId/webhook-event-types",
  ...integrationsGate,
  integrationsCtrl.listWebhookEventTypes
);
orgsRouter.get("/:orgId/webhook-endpoints", ...integrationsGate, integrationsCtrl.listWebhookEndpoints);
orgsRouter.post("/:orgId/webhook-endpoints", ...integrationsGate, integrationsCtrl.createWebhookEndpoint);
orgsRouter.get(
  "/:orgId/webhook-endpoints/:endpointId",
  ...integrationsGate,
  validateWebhookEndpointIdParam,
  integrationsCtrl.getWebhookEndpoint
);
orgsRouter.patch(
  "/:orgId/webhook-endpoints/:endpointId",
  ...integrationsGate,
  validateWebhookEndpointIdParam,
  integrationsCtrl.updateWebhookEndpoint
);
orgsRouter.delete(
  "/:orgId/webhook-endpoints/:endpointId",
  ...integrationsGate,
  validateWebhookEndpointIdParam,
  integrationsCtrl.deleteWebhookEndpoint
);
orgsRouter.post(
  "/:orgId/webhook-endpoints/:endpointId/test",
  ...integrationsGate,
  validateWebhookEndpointIdParam,
  integrationsCtrl.testWebhookEndpoint
);
orgsRouter.post(
  "/:orgId/webhook-endpoints/:endpointId/rotate-secret",
  ...integrationsGate,
  validateWebhookEndpointIdParam,
  integrationsCtrl.rotateWebhookEndpointSecret
);
orgsRouter.get("/:orgId/webhook-deliveries", ...integrationsGate, integrationsCtrl.listWebhookDeliveries);
orgsRouter.get(
  "/:orgId/webhook-deliveries/:deliveryId",
  ...integrationsGate,
  validateWebhookDeliveryIdParam,
  integrationsCtrl.getWebhookDelivery
);
orgsRouter.post(
  "/:orgId/webhook-deliveries/:deliveryId/redeliver",
  ...integrationsGate,
  validateWebhookDeliveryIdParam,
  integrationsCtrl.redeliverWebhookDelivery
);
orgsRouter.get("/:orgId/inbound-events", ...integrationsGate, integrationsCtrl.listInboundEvents);
orgsRouter.get(
  "/:orgId/inbound-events/:provider/:eventId",
  ...integrationsGate,
  integrationsCtrl.getInboundEvent
);

orgsRouter.get("/:orgId/accounting/settings", ...accountingGate, accountingCtrl.getAccountingSettings);
orgsRouter.put("/:orgId/accounting/settings", ...accountingGate, accountingCtrl.updateAccountingSettings);
orgsRouter.get("/:orgId/accounting/ledger", ...accountingGate, accountingCtrl.listLedger);
orgsRouter.get("/:orgId/accounting/ledger.csv", ...accountingGate, accountingCtrl.exportLedgerCsv);
orgsRouter.get("/:orgId/accounting/summary", ...accountingGate, accountingCtrl.getAccountingSummary);
orgsRouter.get(
  "/:orgId/accounting/period-summary",
  ...accountingV2Gate,
  accountingCtrl.getAccountingPeriodSummary
);
orgsRouter.get(
  "/:orgId/accounting/export.csv",
  ...accountingV2Gate,
  accountingCtrl.exportAccountingLedgerCsvV2
);
orgsRouter.get("/:orgId/accounting/documents", ...accountingGate, accountingCtrl.listDocuments);
orgsRouter.post("/:orgId/accounting/documents", ...accountingGate, accountingCtrl.issueAccountingDocument);
orgsRouter.get(
  "/:orgId/accounting/documents/:documentId",
  ...accountingGate,
  accountingCtrl.getAccountingDocument
);
orgsRouter.get(
  "/:orgId/accounting/documents/:documentId/print",
  ...accountingGate,
  accountingCtrl.printAccountingDocument
);
orgsRouter.get("/:orgId/accounting/period-lock", ...accountingGate, accountingCtrl.getPeriodLock);
orgsRouter.put("/:orgId/accounting/period-lock", ...accountingGate, accountingCtrl.setPeriodLock);
orgsRouter.get(
  "/:orgId/accounting/period-lock/history",
  ...accountingGate,
  accountingCtrl.listPeriodLockHistory
);

router.use("/orgs", orgsRouter);

module.exports = router;