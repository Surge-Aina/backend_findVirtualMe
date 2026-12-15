const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const customersService = require("./customers.service");
const { fromServiceError, sendProblem } = require("./problem");

function teamsUnavailable(res) {
  return sendProblem(res, {
    status: 404,
    title: "Not found",
    detail: "Account teams are not enabled",
    code: "not_found",
  });
}

exports.searchCustomers = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const page = await customersService.searchCustomersPage(
      req.params.orgId,
      req.user,
      req.body || {},
      req.query
    );
    res.json(page);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.listCustomers = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const page = await customersService.listCustomersPage(req.params.orgId, req.user, req.query);
    res.json(page);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.getCustomer = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const customer = await customersService.getCustomer(
      req.params.orgId,
      req.user,
      req.params.customerId
    );
    res.json(customer);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Customer not found" });
  }
};

function readIdempotencyKey(req) {
  const raw = req.get("Idempotency-Key") || req.get("idempotency-key");
  return raw == null ? "" : String(raw).trim();
}

exports.createCustomer = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const customer = await customersService.createCustomer(
      req.params.orgId,
      req.user,
      req.body || {},
      readIdempotencyKey(req)
    );
    res.status(201).json(customer);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.updateCustomer = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const ifMatch = req.get("If-Match") || req.get("if-match") || "";
    const customer = await customersService.updateCustomer(
      req.params.orgId,
      req.user,
      req.params.customerId,
      req.body || {},
      ifMatch
    );
    res.json(customer);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Customer not found" });
  }
};

exports.archiveCustomer = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const customer = await customersService.archiveCustomer(
      req.params.orgId,
      req.user,
      req.params.customerId
    );
    res.json(customer);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Customer not found" });
  }
};

exports.unarchiveCustomer = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const customer = await customersService.unarchiveCustomer(
      req.params.orgId,
      req.user,
      req.params.customerId
    );
    res.json(customer);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Customer not found" });
  }
};

exports.deleteCustomer = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await customersService.deleteCustomer(req.params.orgId, req.user, req.params.customerId);
    res.status(204).send();
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Customer not found" });
  }
};