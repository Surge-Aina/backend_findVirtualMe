const { submitBookingRequest } = require("./bookingRequest.service");
const { isHoneypotTripped, silentlyAcceptSpam } = require("../contact/leadFormSpam");
const { isSafeErrorLoggingEnabled } = require("../../shared/config/safeErrorLogging");
const { safeErrorForLog } = require("../../shared/logging/safeError");

exports.submitBookingRequest = async (req, res) => {
  try {
    if (isHoneypotTripped(req.body)) {
      return silentlyAcceptSpam(res);
    }

    const result = await submitBookingRequest(req.body);
    return res.status(201).json(result);
  } catch (error) {
    if (error.name === "BookingRequestError") {
      return res.status(error.status || 400).json({
        success: false,
        code: error.code,
        message: error.message,
        details: error.details,
      });
    }
    if (isSafeErrorLoggingEnabled()) {
      console.error("booking_request_submit_failed", safeErrorForLog(error));
    } else {
      console.error("booking_request_submit_failed");
    }
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};