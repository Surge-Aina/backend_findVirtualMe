const mongoose = require("mongoose");
const Account = require("./models/Account");
const AccountMembership = require("./models/AccountMembership");
const User = require("../../shared/models/User");
const Portfolio = require("../portfolios/models/Portfolio");
const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const { normalizeEmail } = require("./accounts.service");

async function findOwnerAdminAccountId(ownerId) {
  const ownerObjectId = new mongoose.Types.ObjectId(String(ownerId));
  const adminMembership = await AccountMembership.findOne({
    user: ownerObjectId,
    role: "account_admin",
    status: "active",
  })
    .sort({ updatedAt: -1 })
    .lean();
  if (adminMembership?.account) return adminMembership.account;

  const migrated = await Account.findOne({ createdFromOwner: ownerObjectId }).lean();
  return migrated?._id || null;
}

/**
 * Idempotent: returns an account the owner can administer (creates Workspace + membership if needed).
 */
async function ensureOwnerWorkspaceAccount(ownerId) {
  if (!isAccountTeamsEnabled()) return null;

  const ownerObjectId = new mongoose.Types.ObjectId(String(ownerId));
  const existingId = await findOwnerAdminAccountId(ownerObjectId);
  if (existingId) return existingId;

  const user = await User.findById(ownerObjectId).select("email").lean();
  if (!user?.email) return null;

  let accountId;
  try {
    const account = await Account.create({
      name: "Workspace",
      createdFromOwner: ownerObjectId,
      createdBy: ownerObjectId,
    });
    accountId = account._id;
  } catch (err) {
    if (err?.code === 11000) {
      const again = await Account.findOne({ createdFromOwner: ownerObjectId }).lean();
      accountId = again?._id;
    } else {
      throw err;
    }
  }
  if (!accountId) return null;

  const email = normalizeEmail(user.email);
  try {
    await AccountMembership.findOneAndUpdate(
      { account: accountId, email },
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

  return accountId;
}

async function attachPortfolioToOwnerWorkspace(portfolioId, ownerId) {
  if (!isAccountTeamsEnabled()) return null;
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
}

module.exports = {
  ensureOwnerWorkspaceAccount,
  attachPortfolioToOwnerWorkspace,
  findOwnerAdminAccountId,
};