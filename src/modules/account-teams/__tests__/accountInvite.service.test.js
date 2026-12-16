const mongoose = require("mongoose");
delete mongoose.models.AccountMembership;
const Account = require("../models/Account");
const AccountMembership = require("../models/AccountMembership");
const User = require("../../../shared/models/User");
const {
  mintInviteForMembership,
  acceptInviteWithToken,
  revokeInvitesForMembership,
} = require("../accountInvite.service");

jest.mock("../../../shared/services/emailService", () => ({
  isSmtpConfigured: () => false,
  sendWorkspaceInviteEmail: jest.fn(),
}));

const OWNER_ID = "507f1f77bcf86cd799439011";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

describe("accountInvite.service", () => {
  beforeEach(async () => {
    await AccountMembership.deleteMany({});
    await Account.deleteMany({});
  });

  it("accepts valid token and rejects reuse", async () => {
    const email = `invite.${nonce()}@example.test`;
    const user = await User.findOneAndUpdate(
      { email },
      {
        username: `u_${nonce()}`,
        email,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
    const account = await Account.create({ name: "Test", createdBy: OWNER_ID });
    const membership = await AccountMembership.create({
      account: account._id,
      email,
      role: "editor",
      status: "invited",
    });
    const { rawToken } = await mintInviteForMembership(membership._id);
    const result = await acceptInviteWithToken(rawToken, user);
    expect(String(result.accountId)).toBe(String(account._id));
    const row = await AccountMembership.findById(membership._id).lean();
    expect(row.status).toBe("active");

    await expect(acceptInviteWithToken(rawToken, user)).rejects.toMatchObject({
      status: 404,
      code: "invalid_invite",
    });
  });

  it("rejects revoked tokens before acceptance", async () => {
    const email = `revoke.${nonce()}@example.test`;
    const user = await User.findOneAndUpdate(
      { email },
      {
        username: `u_${nonce()}`,
        email,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
    const account = await Account.create({ name: "Test", createdBy: OWNER_ID });
    const membership = await AccountMembership.create({
      account: account._id,
      email,
      role: "editor",
      status: "invited",
    });
    const { rawToken } = await mintInviteForMembership(membership._id);
    await revokeInvitesForMembership(membership._id);
    await expect(acceptInviteWithToken(rawToken, user)).rejects.toMatchObject({
      status: 404,
      code: "invalid_invite",
    });
  });
});