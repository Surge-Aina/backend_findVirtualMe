const SupportForm = require("../../shared/models/supportForm/SupportForm");
const { sendSupportFormEmails } = require("../../shared/services/emailService");
const { buildSupportTicketPayload } = require("./supportPayload");
const { isSafeErrorLoggingEnabled } = require("../../shared/config/safeErrorLogging");
const { errorDetailForLog, errorMessageForLog } = require("../../shared/logging/logSafeError");
const { safeErrorForLog } = require("../../shared/logging/safeError");

exports.createSupportForm = async (req, res) => {
  try {
    const built = buildSupportTicketPayload(req.body, {
      userId: null,
      userStatus: "Guest User",
    });
    if (built.error) {
      return res.status(built.status || 400).json({ error: built.error });
    }

    const sf = new SupportForm(built.payload);
    await sf.save();

    res.status(201).json(sf);
  } catch (err) {
    if (isSafeErrorLoggingEnabled()) {
      console.error("Failed to create support form", safeErrorForLog(err));
    } else {
      console.error("Failed to create support form");
    }
    res.status(400).json({ error: "Failed to create support form" });
  }
};

exports.submitSupportFormWithEmail = async (req, res) => {
  try {
    console.log("Support form submitted");

    let userStatus = "Guest User";
    let userId = null;

    if (req.user) {
      userStatus = "Logged In User";
      userId = req.user.id;
    }

    const built = buildSupportTicketPayload(req.body, { userId, userStatus });
    if (built.error) {
      return res.status(built.status || 400).json({
        error: built.error,
      });
    }

    if (!built.payload.requestType) {
      return res.status(400).json({
        error: "Name, email, request type, and message are required",
      });
    }

    const sf = new SupportForm(built.payload);

    await sf.save();

    console.log("✅ Support request saved");
    console.log("📝 Ticket ID:", sf.ticketID);

    const formData = {
      name: sf.name,
      email: sf.email,
      phone: sf.phone || "",
      requestType: sf.requestType,
      portfolioId: sf.portfolioId || "Not specified",
      message: sf.message,
      userStatus,
    };

    sendSupportFormEmails(formData)
      .then(() => {
        console.log("✅ Support emails sent successfully");
      })
      .catch((error) => {
        console.error("❌ Error sending support emails:", errorMessageForLog(error));
      });

    res.status(201).json(sf);
  } catch (err) {
    console.log(err);
    res.status(400).json({ error: "Failed to create support form" });
  }
};

exports.getTickets = async (req, res) => {
  try {
    const items = await SupportForm.find();
    res.json(items);
  } catch (error) {
    res.status(500).json({ message: "Error fetching tickets" });
  }
};

exports.updateSupportFormStatus = async (req, res) => {
  try {
    const { ticketID } = req.params;
    const { status } = req.body;

    const ALLOWED = ["New", "In Progress", "Completed"];
    if (!ALLOWED.includes(status)) {
      return res.status(400).json({ error: "Invalid status" });
    }

    const update = { status };
    if (status === "Completed") {
      update.completionTime = new Date();
    } else if (status === "In Progress") {
      update.completionTime = null;
    }

    const doc = await SupportForm.findOneAndUpdate(
      { ticketID },
      { $set: update },
      { new: true, runValidators: true },
    );

    if (!doc) {
      return res.status(404).json({ error: "Ticket not found" });
    }
    return res.json(doc);
  } catch (err) {
    console.error("updateSupportFormStatus error:", errorDetailForLog(err));
    return res.status(500).json({ error: "Failed to update status" });
  }
};

exports.deleteTicket = async (req, res) => {
  try {
    const { ticketID } = req.params;
    const doc = await SupportForm.findOneAndDelete({ ticketID });
    if (!doc) return res.status(404).json({ error: "Ticket not found" });
    return res.json({ ok: true, deleted: ticketID });
  } catch (err) {
    console.error("deleteTicket error:", errorDetailForLog(err));
    return res.status(500).json({ error: "Failed to delete ticket" });
  }
};

exports.addReply = async (req, res) => {
  try {
    const { ticketID } = req.params;
    const { message } = req.body;

    if (!message || typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Reply message is required" });
    }

    const doc = await SupportForm.findOneAndUpdate(
      { ticketID },
      { $push: { replies: message.trim() } },
      { new: true },
    );

    if (!doc) return res.status(404).json({ error: "Ticket not found" });

    return res.json({ ok: true, ticketID, replies: doc.replies });
  } catch (err) {
    console.error("addReply error:", errorDetailForLog(err));
    return res.status(500).json({ error: "Failed to add reply" });
  }
};