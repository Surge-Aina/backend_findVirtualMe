const path = require("path");
const contract = require("../../../../docs/shared-admin/users-roles.5b0c702.contract.json");

describe("users-roles OpenAPI contract vs shared-admin 5b0c702", () => {
  it("matches invite routes, idempotency, audit, and problem codes", async () => {
    const SwaggerParser = require("@apidevtools/swagger-parser");
    const specPath = path.join(
      __dirname,
      "../../../../docs/shared-admin/users-roles.openapi.yaml"
    );
    const api = await SwaggerParser.validate(specPath);

    for (const [pathKey, methods] of Object.entries(contract.paths)) {
      expect(api.paths[pathKey]).toBeDefined();
      for (const [method, expected] of Object.entries(methods)) {
        const op = api.paths[pathKey][method];
        expect(op.operationId).toBe(expected.operationId);
        if (expected["x-permission"]) {
          expect(op["x-permission"]).toBe(expected["x-permission"]);
        }
      }
    }

    expect(api.paths["/orgs/{orgId}/invites"].post.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Idempotency-Key", required: true }),
      ])
    );
    expect(api.paths["/orgs/{orgId}/members"].post).toBeUndefined();

    const callerRole = api.components.schemas.Organization.properties.callerRole.enum;
    expect(callerRole).toEqual(contract.tenantRoles);
    expect(callerRole).not.toContain("super_admin");

    const problemEnum = api.components.schemas.Problem.properties.code.enum;
    for (const code of contract.problemCodes) {
      expect(problemEnum).toContain(code);
    }

    expect(api.components.schemas.Member.properties.email["x-pii"]).toBe(true);
    expect(api.components.schemas.Member.properties.emailMasked).toBeDefined();
  });
});