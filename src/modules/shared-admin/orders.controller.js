const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const ordersService = require("./orders.service");
const orderPaymentsService = require("./orderPayments.service");
const { fromServiceError, sendProblem } = require("./problem");

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function teamsUnavailable(res) {
  return sendProblem(res, {
    status: 404,
    title: "Not found",
    detail: "Account teams are not enabled",
    code: "not_found",
  });
}

exports.searchOrders = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const page = await ordersService.searchOrdersPage(
      req.params.orgId,
      req.user,
      req.body || {},
      req.query
    );
    res.json(page);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.listOrders = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const page = await ordersService.listOrdersPage(req.params.orgId, req.user, req.query);
    res.json(page);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.createOrder = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const idempotencyKey =
      cleanString(req.get("Idempotency-Key")) || cleanString(req.get("idempotency-key"));
    const order = await ordersService.createOrder(
      req.params.orgId,
      req.user,
      req.body || {},
      idempotencyKey || undefined
    );
    res.status(201).json(order);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getOrder = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const order = await ordersService.getOrder(req.params.orgId, req.user, req.params.orderId);
    res.json(order);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found" });
  }
};

exports.completeOrder = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const idempotencyKey =
      cleanString(req.get("Idempotency-Key")) || cleanString(req.get("idempotency-key"));
    const order = await ordersService.completeOrder(
      req.params.orgId,
      req.user,
      req.params.orderId,
      idempotencyKey || undefined
    );
    res.json(order);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found", req });
  }
};

exports.listOrderPayments = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const page = await orderPaymentsService.listOrderPaymentsPage(
      req.params.orgId,
      req.user,
      req.params.orderId,
      req.query
    );
    res.json(page);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found", req });
  }
};

exports.createOrderPayment = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const idempotencyKey =
      cleanString(req.get("Idempotency-Key")) || cleanString(req.get("idempotency-key"));
    const payment = await orderPaymentsService.createOrderPayment(
      req.params.orgId,
      req.user,
      req.params.orderId,
      req.body || {},
      idempotencyKey
    );
    res.status(201).json(payment);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found", req });
  }
};

exports.voidOrderPayment = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const idempotencyKey =
      cleanString(req.get("Idempotency-Key")) || cleanString(req.get("idempotency-key"));
    const payment = await orderPaymentsService.voidOrderPayment(
      req.params.orgId,
      req.user,
      req.params.orderId,
      req.params.paymentId,
      idempotencyKey || undefined
    );
    res.json(payment);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found", req });
  }
};

exports.updateOrderStatus = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const order = await ordersService.updateOrderStatus(
      req.params.orgId,
      req.user,
      req.params.orderId,
      req.body || {}
    );
    res.json(order);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found" });
  }
};

exports.cancelOrder = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const idempotencyKey =
      cleanString(req.get("Idempotency-Key")) || cleanString(req.get("idempotency-key"));
    const order = await ordersService.cancelOrder(
      req.params.orgId,
      req.user,
      req.params.orderId,
      req.body || {},
      idempotencyKey || undefined
    );
    res.json(order);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found", req });
  }
};

exports.listOrderNotes = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const page = await ordersService.listOrderNotesPage(
      req.params.orgId,
      req.user,
      req.params.orderId,
      req.query
    );
    res.json(page);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found" });
  }
};

exports.createOrderNote = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const note = await ordersService.createOrderNote(
      req.params.orgId,
      req.user,
      req.params.orderId,
      req.body || {}
    );
    res.status(201).json(note);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Order not found", req });
  }
};