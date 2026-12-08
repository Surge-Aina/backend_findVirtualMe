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
  });
});