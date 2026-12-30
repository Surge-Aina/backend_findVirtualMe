const crypto = require("crypto");
const bcrypt = require("bcrypt");
const User = require("../../../shared/models/User");
const { sendPasswordResetEmail } = require("../../../shared/services/emailService");
const {
  errorDetailForLogPasswordReset,
  errorMessageForLogPasswordReset,
} = require("../../../shared/logging/logSafeError");
const { isPasswordResetHardeningEnabled } = require("../../../shared/config/passwordResetHardening");

const GENERIC_FORGOT_MESSAGE = "If email exists, reset link sent";

function normalizeResetEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

function hasValidEmailShape(email) {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0) return false;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!local || !domain || domain.includes("@")) return false;
  return true;
}

function hashResetToken(rawToken) {
  const material = isPasswordResetHardeningEnabled() ? String(rawToken) : rawToken;
  return crypto.createHash("sha256").update(material).digest("hex");
}

function resolveForgotEmail(email) {
  if (!isPasswordResetHardeningEnabled()) {
    if (!email) {
      return null;
    }
    return email;
  }
  if (typeof email !== "string") {
    return null;
  }
  const normalized = normalizeResetEmail(email);
  if (!normalized || !hasValidEmailShape(normalized)) {
    return null;
  }
  return normalized;
}

// FORGOT PASSWORD
exports.forgotPassword = async (email) => {
  try {
    const lookupEmail = resolveForgotEmail(email);
    if (!lookupEmail) {
      return {
        success: false,
        message: "Email is required",
      };
    }

    const user = await User.findOne({ email: lookupEmail });

    // Security: never reveal if user exists
    if (!user) {
      return {
        success: true,
        message: GENERIC_FORGOT_MESSAGE,
      };
    }

    // Generate token
    const rawToken = crypto.randomBytes(32).toString("hex");

    // Hash token before storing
    const hashedToken = hashResetToken(rawToken);

    const resetExpires = Date.now() + 15 * 60 * 1000; // 15 mins

    if (isPasswordResetHardeningEnabled()) {
      await User.findOneAndUpdate(
        { _id: user._id },
        {
          $set: {
            resetPasswordToken: hashedToken,
            resetPasswordExpires: resetExpires,
          },
        },
      );
    } else {
      user.resetPasswordToken = hashedToken;
      user.resetPasswordExpires = resetExpires;
      await user.save();
    }

    // Create reset URL
    const resetURL = `${process.env.FRONTEND_URL}/reset-password/${rawToken}`;

    // Send email (non-blocking like your contact form pattern)
    sendPasswordResetEmail(user.email, user.name || user.username, resetURL)
      .then(() => {
        if (isPasswordResetHardeningEnabled()) {
          console.log(JSON.stringify({ event: "password_reset_email_sent" }));
        } else {
          console.log(" Reset email sent");
        }
      })
      .catch((err) =>
        console.error(
          " Error sending reset email:",
          errorMessageForLogPasswordReset(err),
        ),
      );

    return {
      success: true,
      message: GENERIC_FORGOT_MESSAGE,
    };
  } catch (error) {
    console.error("Forgot password service error:", errorDetailForLogPasswordReset(error));
    throw error;
  }
};

// RESET PASSWORD
exports.resetPassword = async (token, newPassword) => {
  try {
    if (!token || !newPassword) {
      return {
        success: false,
        message: "Token and new password are required",
      };
    }

    // Hash incoming token to compare
    const hashedToken = hashResetToken(token);

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() },
    });

    if (!user) {
      return {
        success: false,
        message: "Invalid or expired token",
      };
    }

    const passwordStrengthMessage =
      "Password must be at least 8 characters and include uppercase, lowercase, number, and special character";

    if (isPasswordResetHardeningEnabled()) {
      if (typeof newPassword !== "string" || !newPassword) {
        return {
          success: false,
          message: passwordStrengthMessage,
        };
      }
    }

    if (!user.password) {
      return {
        success: false,
        message: "This account does not use a password",
      };
    }

    // Optional: prevent same password reuse
    const isSame = await bcrypt.compare(newPassword, user.password);
    if (isSame) {
      return {
        success: false,
        message: "New password must be different from old password",
      };
    }

    //  Validate password strength (same as your changePassword)
    const passwordRegex =
      /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[@$!%*?&]).{8,}$/;

    if (!passwordRegex.test(newPassword)) {
      return {
        success: false,
        message: passwordStrengthMessage,
      };
    }

    // Hash new password (same pattern as your controller)
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    if (isPasswordResetHardeningEnabled()) {
      const claimed = await User.findOneAndUpdate(
        {
          _id: user._id,
          resetPasswordToken: hashedToken,
          resetPasswordExpires: { $gt: Date.now() },
        },
        {
          $set: { password: hashedPassword },
          $unset: { resetPasswordToken: "", resetPasswordExpires: "" },
        },
        { new: true },
      );
      if (!claimed) {
        return {
          success: false,
          message: "Invalid or expired token",
        };
      }
    } else {
      user.password = hashedPassword;
      user.resetPasswordToken = undefined;
      user.resetPasswordExpires = undefined;
      await user.save();
    }

    return {
      success: true,
      message: "Password reset successful",
    };
  } catch (error) {
    console.error(" Reset password service error:", errorDetailForLogPasswordReset(error));
    throw error;
  }
};