const path = require("path");

describe("orders OpenAPI spec", () => {
  it("validates against OpenAPI 3.1", async () => {
    const SwaggerParser = require("@apidevtools/swagger-parser");
    const specPath = path.join(
      __dirname,
      "../../../../docs/shared-admin/orders.openapi.yaml"
    );
    const api = await SwaggerParser.validate(specPath);
    expect(api.openapi).toMatch(/^3\.1\./);
    expect(api.paths["/orgs/{orgId}/orders"].get["x-permission"]).toBe("orders:read");
    expect(api.paths["/orgs/{orgId}/orders/search"].post["x-permission"]).toBe("orders:read");
    expect(api.paths["/orgs/{orgId}/orders/{orderId}"].patch["x-permission"]).toBe("orders:update");
    expect(api.paths["/orgs/{orgId}/orders/{orderId}/complete"].post["x-permission"]).toBe(
      "orders:update"
    );
    expect(api.components.schemas.OrderSearchRequest.properties.q["x-pii"]).toBe(true);
  });
});