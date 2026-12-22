const mongoose = require("mongoose");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const Account = require("../../account-teams/models/Account");
const User = require("../../../shared/models/User");
const accountsService = require("../../account-teams/accounts.service");
const usersRolesService = require("../usersRoles.service");

jest.mock("../../account-teams/accounts.service", () => {
  const actual = jest.requireActual("../../account-teams/accounts.service");
  return {
    ...actual,
    requireOrgReadAccess: jest.fn(),
  };
});

describe("usersRoles.service member list display names", () => {
  const orgId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const actor = { _id: new mongoose.Types.ObjectId() };

  const accountDoc = {
    _id: orgId,
    name: "Example Org",
    createdFromOwner: userId,
    createdBy: userId,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    accountsService.requireOrgReadAccess.mockResolvedValue({ role: "account_admin" });
    jest.spyOn(Account, "findById").mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(accountDoc),
      }),
      lean: jest.fn().mockResolvedValue(accountDoc),
    }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns username instead of schema default displayName", async () => {
    jest.spyOn(AccountMembership, "findOne").mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        _id: memberId,
        account: orgId,
        user: userId,
        role: "account_member",
        status: "active",
        email: "member@example.test",
      }),
    });
    jest.spyOn(User, "find").mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: userId,
            displayName: "Default Display Name",
            username: "member@example.test",
          },
        ]),
      }),
    });

    const member = await usersRolesService.getMember(String(orgId), actor, String(memberId));
    expect(member.name).toBe("member@example.test");
  });

  it("returns email when displayName is default and username is empty", async () => {
    jest.spyOn(AccountMembership, "findOne").mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        _id: memberId,
        account: orgId,
        user: userId,
        role: "account_member",
        status: "active",
        email: "fallback@example.test",
      }),
    });
    jest.spyOn(User, "find").mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: userId,
            displayName: "Default Display Name",
            email: "fallback@example.test",
          },
        ]),
      }),
    });

    const member = await usersRolesService.getMember(String(orgId), actor, String(memberId));
    expect(member.name).toBe("fallback@example.test");
  });

  it("preserves a real custom displayName", async () => {
    jest.spyOn(AccountMembership, "findOne").mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        _id: memberId,
        account: orgId,
        user: userId,
        role: "account_member",
        status: "active",
      }),
    });
    jest.spyOn(User, "find").mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: userId,
            displayName: "Custom Display",
            username: "ignored_user",
          },
        ]),
      }),
    });

    const member = await usersRolesService.getMember(String(orgId), actor, String(memberId));
    expect(member.name).toBe("Custom Display");
  });
});