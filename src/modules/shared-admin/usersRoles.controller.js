const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const usersRolesService = require("./usersRoles.service");
const { fromServiceError, sendProblem } = require("./problem");

function teamsUnavailable(res) {
  return sendProblem(res, {
    status: 404,
    title: "Not found",
    detail: "Account teams are not enabled",
    code: "not_found",
  });
}

exports.getOrg = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const org = await usersRolesService.getOrg(req.params.orgId, req.user);
    res.json(org);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.listMembers = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const page = await usersRolesService.listMembersPage(req.params.orgId, req.user, req.query);
    res.json(page);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.createMember = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const { email, role } = req.body || {};
    if (!email || !role) {
      return sendProblem(res, {
        status: 400,
        title: "Bad request",
        detail: "email and role are required",
        code: "bad_request",
      });
    }
    const member = await usersRolesService.createMember(req.params.orgId, req.user, {
      email,
      role,
    });
    res.status(201).json(member);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.updateMember = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const { role } = req.body || {};
    if (!role) {
      return sendProblem(res, {
        status: 400,
        title: "Bad request",
        detail: "role is required",
        code: "bad_request",
      });
    }
    const member = await usersRolesService.updateMember(
      req.params.orgId,
      req.user,
      req.params.memberId,
      { role }
    );
    res.json(member);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Member not found" });
  }
};

exports.deleteMember = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await usersRolesService.deleteMember(req.params.orgId, req.user, req.params.memberId);
    res.status(204).end();
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Member not found" });
  }
};

exports.listRoles = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await usersRolesService.getOrg(req.params.orgId, req.user);
    res.json(usersRolesService.listRoles());
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.updateOrg = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const { name } = req.body || {};
    if (name === undefined || name === null) {
      return sendProblem(res, {
        status: 400,
        title: "Bad request",
        detail: "name is required",
        code: "bad_request",
      });
    }
    const org = await usersRolesService.updateOrg(req.params.orgId, req.user, { name });
    res.json(org);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.listInvites = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await usersRolesService.listInvites(req.params.orgId, req.user);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.createInvite = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await usersRolesService.createInvite(req.params.orgId, req.user);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.revokeInvite = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await usersRolesService.revokeInvite(req.params.orgId, req.user);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.getMyPermissions = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const payload = await usersRolesService.getMyPermissions(req.params.orgId, req.user);
    res.json(payload);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};