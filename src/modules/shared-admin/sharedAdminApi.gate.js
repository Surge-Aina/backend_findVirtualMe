const { isSharedAdminApiEnabled } = require("../../shared/config/sharedAdminApi");
const {
  isSharedAdminCustomersModuleEnabled,
} = require("../../shared/config/sharedAdminCustomers");
const { isSharedAdminOrdersModuleEnabled } = require("../../shared/config/sharedAdminOrders");
const {
  isSharedAdminAccountingModuleEnabled,
} = require("../../shared/config/sharedAdminAccounting");
const {
  isSharedAdminIntegrationsModuleEnabled,
} = require("../../shared/config/sharedAdminIntegrations");
const { sendProblem } = require("./problem");

function sharedAdminApiGate(req, res, next) {
  if (!isSharedAdminApiEnabled()) {
    return sendProblem(res, {
      status: 503,
      title: "Service unavailable",
      detail: "Shared admin API is disabled",
      code: "module_disabled",
    });
  }
  return next();
}

function sharedAdminCustomersModuleGate(req, res, next) {
  if (!isSharedAdminCustomersModuleEnabled()) {
    return sendProblem(res, {
      status: 503,
      title: "Service unavailable",
      detail: "Shared admin customers module is disabled",
      code: "module_disabled",
    });
  }
  return next();
}

function sharedAdminOrdersModuleGate(req, res, next) {
  if (!isSharedAdminOrdersModuleEnabled()) {
    return sendProblem(res, {
      status: 503,
      title: "Service unavailable",
      detail: "Shared admin orders module is disabled",
      code: "module_disabled",
    });
  }
  return next();
}

function sharedAdminAccountingModuleGate(req, res, next) {
  if (!isSharedAdminAccountingModuleEnabled()) {
    return sendProblem(res, {
      status: 503,
      title: "Service unavailable",
      detail: "Shared admin accounting module is disabled",
      code: "module_disabled",
    });
  }
  return next();
}

function sharedAdminIntegrationsModuleGate(req, res, next) {
  if (!isSharedAdminIntegrationsModuleEnabled()) {
    return sendProblem(res, {
      status: 503,
      title: "Service unavailable",
      detail: "Shared admin integrations module is disabled",
      code: "module_disabled",
    });
  }
  return next();
}

module.exports = {
  sharedAdminApiGate,
  sharedAdminCustomersModuleGate,
  sharedAdminOrdersModuleGate,
  sharedAdminAccountingModuleGate,
  sharedAdminIntegrationsModuleGate,
};