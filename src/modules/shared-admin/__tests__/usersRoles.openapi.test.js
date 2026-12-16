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
    expect(api.info.version).toBe("0.3.0");
    expect(api.paths["/orgs/{orgId}/members"]).toBeDefined();
    expect(api.paths["/invites/accept"]).toBeDefined();
    expect(api.paths["/orgs/{orgId}/members/audit"]).toBeDefined();

    expect(api.paths["/orgs/{orgId}/members"].get["x-permission"]).toBe("members:read");
    expect(api.paths["/orgs/{orgId}/members"].post).toBeUndefined();
    expect(api.paths["/orgs/{orgId}/members/{memberId}"].get["x-permission"]).toBe("members:read");
    expect(api.paths["/orgs/{orgId}/invites"].post["x-permission"]).toBe("members:invite");
    expect(api.paths["/orgs/{orgId}/invites/{inviteId}/regenerate"].post.operationId).toBe(
      "regenerateInvite"
    );
  });
});