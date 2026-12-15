const path = require("path");

describe("customers OpenAPI spec", () => {
  it("validates against OpenAPI 3.1", async () => {
    const SwaggerParser = require("@apidevtools/swagger-parser");
    const specPath = path.join(
      __dirname,
      "../../../../docs/shared-admin/customers.openapi.yaml"
    );
    const api = await SwaggerParser.validate(specPath);
    expect(api.openapi).toMatch(/^3\.1\./);
    expect(api.paths["/orgs/{orgId}/customers"].get["x-permission"]).toBe("customers:read");
    expect(api.paths["/orgs/{orgId}/customers/search"].post["x-permission"]).toBe("customers:read");
    expect(api.components.schemas.CustomerSearchRequest.properties.email["x-pii"]).toBe(true);
    expect(api.components.schemas.CustomerSearchRequest.properties.phone["x-pii"]).toBe(true);
    expect(api.paths["/orgs/{orgId}/customers"].post["x-permission"]).toBe("customers:create");
    expect(api.paths["/orgs/{orgId}/customers/{customerId}"].patch["x-permission"]).toBe(
      "customers:update"
    );
    expect(api.paths["/orgs/{orgId}/customers/{customerId}"].delete["x-permission"]).toBe(
      "customers:delete"
    );
  });
});