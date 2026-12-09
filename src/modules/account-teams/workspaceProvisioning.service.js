const mongoose = require("mongoose");
const Account = require("./models/Account");
const AccountMembership = require("./models/AccountMembership");
const User = require("../../shared/models/User");
const Portfolio = require("../portfolios/models/Portfolio");
const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const { normalizeEmail, defaultWorkspaceNameForUser } = require("./accounts.service");

function logProvisionFailure(ownerId, portfolioId, err) {
  console.error(
    JSON.stringify({
      event: "workspace_provision_failed",
      ownerId: ownerId != null ? String(ownerId) : undefined,
      portfolioId: portfolioId != null ? String(portfolioId) : undefined,
      error: err?.name || "Error",
    })
  );
}

async function findOwnerPersonalWorkspaceAccountId(ownerId) {
  const ownerObjectId = new mongoose.Types.ObjectId(String(ownerId));
  const migrated = await Account.findOne({ createdFromOwner: ownerObjectId }).lean();
  return migrated?._id || null;
}

/**
 * Returns the owner's personal workspace account (createdFromOwner only — never another team's admin account).
 */
async function findOwnerAdminAccountId(ownerId) {
  return findOwnerPersonalWorkspaceAccountId(ownerId);
}

/**
 * Idempotent: ensures one Workspace account per owner via createdFromOwner upsert.
 */
async function ensureOwnerWorkspaceAccount(ownerId) {
  if (!isAccountTeamsEnabled()) return null;

  const ownerObjectId = new mongoose.Types.ObjectId(String(ownerId));
  const existingId = await findOwnerPersonalWorkspaceAccountId(ownerObjectId);
  if (existingId) return existingId;

  const user = await User.findById(ownerObjectId)
    .select("email businessName firstName lastName name displayName username")
    .lean();
  if (!user?.email) return null;

  let account;
  try {
    account = await Account.findOneAndUpdate(
      { createdFromOwner: ownerObjectId },
      {
        $setOnInsert: {
          name: defaultWorkspaceNameForUser(user),
          createdFromOwner: ownerObjectId,
          createdBy: ownerObjectId,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      account = await Account.findOne({ createdFromOwner: ownerObjectId }).lean();
    } else {
      throw err;
    }
  }
  if (!account?._id) return null;

  const email = normalizeEmail(user.email);
  try {
    await AccountMembership.findOneAndUpdate(
      { account: account._id, email },
      {
        $set: {
          user: ownerObjectId,
          role: "account_admin",
          status: "active",
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }

  return account._id;
}

async function attachPortfolioToOwnerWorkspace(portfolioId, ownerId) {
  if (!isAccountTeamsEnabled()) return null;
  try {
    const accountId = await ensureOwnerWorkspaceAccount(ownerId);
    if (!accountId) return null;

    await Portfolio.updateOne(
      {
        _id: portfolioId,
        owner: ownerId,
        $or: [{ account: null }, { account: { $exists: false } }],
      },
      { $set: { account: accountId } }
    );
    return accountId;
  } catch (err) {
    logProvisionFailure(ownerId, portfolioId, err);
    return null;
  }
}

module.exports = {
  ensureOwnerWorkspaceAccount,
  attachPortfolioToOwnerWorkspace,
  findOwnerAdminAccountId,
  findOwnerPersonalWorkspaceAccountId,
  logProvisionFailure,
};