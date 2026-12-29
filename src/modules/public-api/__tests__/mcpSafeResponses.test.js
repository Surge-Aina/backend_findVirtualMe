const express = require("express");
const request = require("supertest");
const User = require("../../../shared/models/User");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { resetPublicApiRateLimits } = require("../rateLimit");
const {
  scrubMcpVersionPayload,
  scrubMcpDiffPayload,
  mcpToolErrorPayload,
} = require("../mcpSafeResponses");

const mcpApp = express();
mcpApp.use(express.json());
mountMcp(mcpApp);

const FLAG = "FEATURE_MCP_SAFE_RESPONSES_ENABLED";
const flagSnapshot = process.env[FLAG];

describe("MCP safe responses", () => {
  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
    jest.restoreAllMocks();
  });

  it("flag off: mcpToolErrorPayload returns raw error message and details", () => {
    delete process.env[FLAG];
    const err = {
      code: "validation_error",
      status: 400,
      message: "owner@example.test failed",
      details: { ownerEmail: "owner@example.test", token: "secret-token" },
    };
    const payload = JSON.parse(mcpToolErrorPayload(err).content[0].text);
    expect(payload.code).toBe("validation_error");
    expect(payload.message).toContain("owner@example.test");
    expect(payload.details.token).toBe("secret-token");
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("scrubs sensitive fields from version snapshots but keeps public contact email", () => {
      const raw = {
        siteId: "507f1f77bcf86cd799439011",
        versionNumber: 1,
        snapshot: {
          title: "Synthetic Site",
          sections: [
            {
              _id: "sec_contact",
              type: "contact",
              order: 0,
              data: {
                email: "hello@example.test",
                ownerEmail: "owner-secret@example.test",
                token: "abc123",
                nested: { apiKey: "nested-key", label: "Public" },
              },
            },
          ],
        },
      };
      const scrubbed = scrubMcpVersionPayload(raw);
      const data = scrubbed.snapshot.sections[0].data;
      expect(data.email).toBe("hello@example.test");
      expect(data.ownerEmail).toBeUndefined();
      expect(data.token).toBeUndefined();
      expect(data.nested.apiKey).toBeUndefined();
      expect(data.nested.label).toBe("Public");
      expect(scrubbed.snapshot.sections[0]._id).toBe("sec_contact");
    });

    it("drops sensitive diff paths and scrubs before/after values", () => {
      const raw = {
        summary: { changed: 2 },
        changes: [
          {
            path: "sections.data.ownerEmail",
            before: "old@example.test",
            after: "new@example.test",
          },
          {
            path: "settings.title",
            before: "A",
            after: "B",
          },
          {
            path: "sections.data.token",
            before: "t1",
            after: "t2",
          },
        ],
      };
      const scrubbed = scrubMcpDiffPayload(raw);
      expect(scrubbed.changes).toHaveLength(1);
      expect(scrubbed.changes[0].path).toBe("settings.title");
    });

    it("preserves known client validation errors from existing tools", () => {
      const cases = [
        { err: Object.assign(new Error("cursor is invalid"), { code: "invalid_cursor" }), code: "invalid_cursor" },
        { err: Object.assign(new Error("limit must be an integer from 1 to 100"), { code: "invalid_limit" }), code: "invalid_limit" },
        { err: { code: "validation_error", status: 400, message: "settings must be an object" }, code: "validation_error" },
        { err: { code: "not_found", status: 404, message: "Site not found" }, code: "not_found" },
        { err: { code: "conflict", status: 409, message: "slug already in use" }, code: "conflict" },
        { err: { code: "forbidden", status: 403, message: "Forbidden" }, code: "forbidden" },
        { err: { code: "DRAFTS_REQUIRED", status: 403, message: "Site drafts must be enabled" }, code: "DRAFTS_REQUIRED" },
        { err: { code: "insufficient_scope", status: 403, message: "Missing scope" }, code: "insufficient_scope" },
      ];

      for (const { err, code } of cases) {
        const payload = JSON.parse(mcpToolErrorPayload(err).content[0].text);
        expect(payload).toEqual(
          expect.objectContaining({
            code,
            message: expect.any(String),
          })
        );
        expect(payload.code).not.toBe("internal_error");
      }
    });

    it("maps system error codes to internal_error when flag is on", () => {
      process.env.FEATURE_MCP_SAFE_RESPONSES_ENABLED = "true";
      const network = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
      const timedOut = Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
      for (const err of [network, timedOut]) {
        const payload = JSON.parse(mcpToolErrorPayload(err).content[0].text);
        expect(payload).toEqual({ code: "internal_error", message: "internal_error" });
      }
    });

    it("returns generic internal_error for unexpected failures and preserves not_found", () => {
      const logSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      const dup = new Error('E11000 duplicate key error collection: portfolios index: slug_1 dup key: { slug: "x" }');
      dup.code = 11000;
      const generic = JSON.parse(mcpToolErrorPayload(dup).content[0].text);
      expect(generic).toEqual({ code: "internal_error", message: "internal_error" });
      expect(logSpy).toHaveBeenCalledWith(
        "mcp_unexpected_error",
        expect.objectContaining({ name: "Error", code: 11000 })
      );
      expect(JSON.stringify(generic)).not.toContain("dup key");

      const notFound = {
        code: "not_found",
        status: 404,
        message: "Version not found",
      };
      const nf = JSON.parse(mcpToolErrorPayload(notFound).content[0].text);
      expect(nf.code).toBe("not_found");
      expect(nf.message).toBe("Version not found");
    });

    it("list_sites keeps invalid_cursor through MCP when flag is on", async () => {
      process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = "true";
      resetPublicApiRateLimits();
      const stamp = `${Date.now()}_${Math.random()}`;
      const user = await User.create({
        username: `mcp_safe_${stamp}`,
        email: `safe.${stamp}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${stamp}`,
        practiceId: `pid_${stamp}`,
        role: "customer",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Safe" });
      const res = await request(mcpApp)
        .post("/api/mcp")
        .set("Authorization", `Bearer ${key.secret}`)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "list_sites", arguments: { cursor: "not-valid-cursor!!!" } },
        });
      expect(res.status).toBe(200);
      const text = JSON.stringify(res.body);
      expect(text).toContain("invalid_cursor");
      expect(text).not.toContain("internal_error");
      delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
    });
  });
});