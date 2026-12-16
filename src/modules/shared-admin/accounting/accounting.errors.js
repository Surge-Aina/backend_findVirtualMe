function accountingError(message, { status = 400, code = "bad_request", ...extra } = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

module.exports = { accountingError };