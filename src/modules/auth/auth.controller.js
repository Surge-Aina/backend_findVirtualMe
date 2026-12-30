const User = require("../../shared/models/User");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { buildLoginSuccessPayload } = require("./auth.service");
const {
  activateInvitedMembershipsForUser,
} = require("../account-teams/membershipActivation.service");
const {
  ensureOwnerWorkspaceAccount,
  logProvisionFailure,
} = require("../account-teams/workspaceProvisioning.service");
const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const { isAuthUsernameLoginEnabled } = require("../../shared/config/authUsernameLogin");
const { errorDetailForLogAuthUsernameLogin } = require("../../shared/logging/logSafeError");

function hasValidEmailShape(email) {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0) return false;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!local || !domain || domain.includes("@")) return false;
  return true;
}

function validationErrorResponse(res, message) {
  return res.status(400).json({
    error: "validation_error",
    message,
  });
}

exports.signupUser = async (req, res) => {
  if (!isAuthUsernameLoginEnabled()) {
    try {
      const { name, username, email, password } = req.body;
      if (!name || !username || !email || !password) {
        return res.status(400).json({
          error: "validation_error",
          message: "name, username, email, and password are required",
        });
      }

      const emailQuery = typeof email === "string" ? email.trim() : "";
      const usernameQuery = typeof username === "string" ? username.trim() : "";

      const userExists = await User.findOne({ email: emailQuery });
      if (userExists)
        return res.status(400).json({ message: "User already exists" });

      const usernameTaken = await User.findOne({ username: usernameQuery });
      if (usernameTaken) {
        return res.status(409).json({
          error: "conflict",
          message: "Username already in use",
        });
      }

      const hashed = await bcrypt.hash(password, 10);

      const newUser = new User({
        name,
        username: usernameQuery,
        email: emailQuery,
        password: hashed,
        authProvider: "local",
      });
      await newUser.save();

      if (isAccountTeamsEnabled()) {
        await activateInvitedMembershipsForUser(newUser);
        try {
          await ensureOwnerWorkspaceAccount(newUser._id);
        } catch (provisionErr) {
          logProvisionFailure(newUser._id, null, provisionErr);
        }
      }

      const token = jwt.sign({ id: newUser._id }, process.env.JWT_SECRET, {
        expiresIn: "7d",
      });
      res.status(201).json({ name, username, email, token });
    } catch (err) {
      if (err?.code === 11000) {
        const field = err.keyPattern?.username ? "username" : "email";
        return res.status(409).json({
          error: "conflict",
          message: field === "username" ? "Username already in use" : "User already exists",
        });
      }
      res.status(500).json({ error: err.message });
    }
    return;
  }

  try {
    const { name, username, email, password } = req.body;
    if (
      typeof name !== "string" ||
      typeof username !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string"
    ) {
      return validationErrorResponse(
        res,
        "name, username, email, and password are required"
      );
    }

    const trimmedName = name.trim();
    const trimmedUsername = username.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName || !trimmedUsername || !trimmedEmail || !password) {
      return validationErrorResponse(
        res,
        "name, username, email, and password are required"
      );
    }
    if (!hasValidEmailShape(email)) {
      return validationErrorResponse(res, "Invalid email address");
    }

    const userExists = await User.findOne({ email: trimmedEmail });
    if (userExists)
      return res.status(400).json({ message: "User already exists" });

    const usernameTaken = await User.findOne({ username: trimmedUsername });
    if (usernameTaken) {
      return res.status(409).json({
        error: "conflict",
        message: "Username already in use",
      });
    }

    const hashed = await bcrypt.hash(password, 10);

    const newUser = new User({
      name: trimmedName,
      username: trimmedUsername,
      email: trimmedEmail,
      password: hashed,
      authProvider: "local",
    });
    await newUser.save();

    if (isAccountTeamsEnabled()) {
      await activateInvitedMembershipsForUser(newUser);
      try {
        await ensureOwnerWorkspaceAccount(newUser._id);
      } catch (provisionErr) {
        logProvisionFailure(newUser._id, null, provisionErr);
      }
    }

    const token = jwt.sign({ id: newUser._id }, process.env.JWT_SECRET, {
      expiresIn: "7d",
    });
    res.status(201).json({
      name: trimmedName,
      username: trimmedUsername,
      email: trimmedEmail,
      token,
    });
  } catch (err) {
    if (err?.name === "ValidationError") {
      return validationErrorResponse(res, "Invalid user data");
    }
    if (err?.code === 11000) {
      const field = err.keyPattern?.username ? "username" : "email";
      return res.status(409).json({
        error: "conflict",
        message: field === "username" ? "Username already in use" : "User already exists",
      });
    }
    console.error("signup_error", errorDetailForLogAuthUsernameLogin(err));
    res.status(500).json({ error: "internal_error" });
  }
};

exports.loginUser = async (req, res) => {
  if (!isAuthUsernameLoginEnabled()) {
    try {
      const { email, password } = req.body;
      if (!email || !password)
        return res.status(400).json({ message: "Email and Password needed" });

      const emailQuery = typeof email === "string" ? email.trim() : "";
      const user = await User.findOne({ email: emailQuery });
      if (!user)
        return res
          .status(400)
          .json({ message: "User not found for this portfolio" });

      const valid = await bcrypt.compare(password, user.password);
      if (!valid) return res.status(400).json({ message: "Invalid credentials" });

      if (isAccountTeamsEnabled()) {
        await activateInvitedMembershipsForUser(user);
      }

      res.status(201).json(buildLoginSuccessPayload(user));
    } catch (err) {
      console.log("error loggin in: ", err);
      res.status(500).json({ message: "error loggin in", error: err.message });
    }
    return;
  }

  try {
    const { email, username, password } = req.body;
    if (typeof password !== "string" || !password) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const hasEmail = Object.prototype.hasOwnProperty.call(req.body, "email");
    const hasUsername = Object.prototype.hasOwnProperty.call(req.body, "username");

    let emailTrimmed;
    let usernameTrimmed;
    if (hasEmail) {
      if (typeof email !== "string") {
        return res.status(400).json({ message: "Invalid credentials" });
      }
      emailTrimmed = email.trim();
    }
    if (hasUsername) {
      if (typeof username !== "string") {
        return res.status(400).json({ message: "Invalid credentials" });
      }
      usernameTrimmed = username.trim();
    }

    if (hasEmail && hasUsername && emailTrimmed !== usernameTrimmed) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    let identifier;
    if (hasEmail) {
      if (!emailTrimmed) {
        return res.status(400).json({ message: "Invalid credentials" });
      }
      identifier = emailTrimmed;
    } else if (hasUsername) {
      if (!usernameTrimmed) {
        return res.status(400).json({ message: "Invalid credentials" });
      }
      identifier = usernameTrimmed;
    } else {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const emailLookup = identifier.toLowerCase();
    let user = await User.findOne({ email: emailLookup });
    if (!user) {
      user = await User.findOne({ username: identifier });
    }
    if (!user || user.authProvider !== "local" || !user.password) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    if (isAccountTeamsEnabled()) {
      await activateInvitedMembershipsForUser(user);
    }

    res.status(201).json(buildLoginSuccessPayload(user));
  } catch (err) {
    console.error("login_error", errorDetailForLogAuthUsernameLogin(err));
    res.status(500).json({ message: "error loggin in" });
  }
};