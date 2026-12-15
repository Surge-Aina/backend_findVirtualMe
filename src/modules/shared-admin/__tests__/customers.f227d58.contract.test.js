const path = require("path");
const contract = require("../../../../docs/shared-admin/customers.f227d58.contract.json");

describe("customers OpenAPI contract vs shared-admin f227d58", () => {
  it("matches idempotency, search, versioning, and problem codes", async () => {
    const SwaggerParser = require("@apidevtools/swagger-parser");
    const specPath = path.join(__dirname, "../../../../docs/shared-admin/customers.openapi.yaml");
    const api = await SwaggerParser.validate(specPath);

    expect(api.paths["/orgs/{orgId}/customers"].post.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Idempotency-Key", required: true }),
      ])
    );
    expect(api.paths["/orgs/{orgId}/customers/{customerId}"].patch.parameters).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "If-Match", required: true })])
    );

    const searchSchema = api.components.schemas.CustomerSearchRequest.properties;
    expect(searchSchema.email["x-pii"]).toBe(true);
    expect(searchSchema.phone["x-pii"]).toBe(true);
    expect(api.components.schemas.Customer.properties.version).toBeDefined();

    const problemEnum = api.components.schemas.Problem.properties.code.enum;
    for (const code of contract.problemCodes) {
      expect(problemEnum).toContain(code);
    }
    expect(api.components.schemas.Problem.properties.existingCustomerId).toBeDefined();
    expect(api.components.schemas.Problem.properties.matchedField.enum).toEqual(["email", "phone"]);
  });
});