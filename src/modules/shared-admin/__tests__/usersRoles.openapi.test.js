const path = require("path");

describe("users-roles OpenAPI spec", () => {
  it("validates against OpenAPI 3.1", async () => {
    const SwaggerParser = require("@apidevtools/swagger-parser");
    const specPath = path.join(
      __dirname,
      "../../../../docs/shared-admin/users-roles.openapi.yaml"
    );
    const api = await SwaggerParser.validate(specPath);
    expect(api.openapi).toMatch(/^3\.1\./);
    expect(api.info.version).toBe("0.1.0");
    expect(api.paths["/orgs/{orgId}/members"]).toBeDefined();
    expect(api.paths["/orgs/{orgId}/me/permissions"]).toBeDefined();

    const membersGet = api.paths["/orgs/{orgId}/members"].get;
    expect(membersGet["x-permission"]).toBe("members:read");
    expect(api.paths["/orgs/{orgId}"].get["x-permission"]).toBe("org:read");
    expect(api.paths["/orgs/{orgId}/me/permissions"].get["x-permission"]).toBe("org:read");
    expect(api.paths["/orgs/{orgId}/members"].post["x-permission"]).toBe("members:invite");
    expect(api.paths["/orgs/{orgId}/members/{memberId}"].patch["x-permission"]).toBe(
      "members:update_role"
    );
    expect(api.paths["/orgs/{orgId}/members/{memberId}"].delete["x-permission"]).toBe(
      "members:remove"
    );
    expect(api.paths["/orgs/{orgId}/roles"].get["x-permission"]).toBe("roles:read");
    expect(api.paths["/orgs/{orgId}"].patch["x-permission"]).toBe("org:update");
    expect(api.paths["/orgs/{orgId}/invites"].get["x-permission"]).toBe("invites:read");
    expect(api.paths["/orgs/{orgId}/invites"].post["x-permission"]).toBe("members:invite");
    expect(api.paths["/orgs/{orgId}/invites/{inviteId}"].delete["x-permission"]).toBe(
      "invites:revoke"
    );
    expect(api.paths["/orgs/{orgId}/invites"].get["x-optional"]).toBe(true);
  });
});