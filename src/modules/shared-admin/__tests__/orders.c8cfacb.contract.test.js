const path = require("path");
const contract = require("../../../../docs/shared-admin/orders.c8cfacb.contract.json");

describe("orders OpenAPI contract vs shared-admin c8cfacb", () => {
  it("matches payment paths, permissions, and problem codes", async () => {
    const SwaggerParser = require("@apidevtools/swagger-parser");
    const specPath = path.join(__dirname, "../../../../docs/shared-admin/orders.openapi.yaml");
    const api = await SwaggerParser.validate(specPath);

    for (const [pathKey, methods] of Object.entries(contract.paths)) {
      expect(api.paths[pathKey]).toBeDefined();
      for (const [method, expected] of Object.entries(methods)) {
        expect(api.paths[pathKey][method].operationId).toBe(expected.operationId);
        expect(api.paths[pathKey][method]["x-permission"]).toBe(expected["x-permission"]);
      }
    }

    const problemEnum = api.components.schemas.Problem.properties.code.enum;
    for (const code of contract.problemCodes) {
      expect(problemEnum).toContain(code);
    }
    expect(api.components.schemas.PaymentMethod.enum).toEqual(contract.paymentMethods);
    expect(api.components.schemas.PaymentStatus.enum).toEqual(contract.paymentStatuses);
    expect(api.components.schemas.PaymentCreate.properties.note["x-pii"]).toBe(true);
    expect(api.paths["/orgs/{orgId}/orders/{orderId}/payments"].post.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Idempotency-Key", required: true }),
      ])
    );
  });
});