const express = require("express");
const request = require("supertest");
const corsMiddleware = require("../cors.middleware");

describe("cors.middleware preflight", () => {
  const app = express();
  app.use(corsMiddleware);
  app.get("/api/portfolios/mine", (_req, res) => {
    res.json({ ok: true });
  });

  it("allows authorization, content-type, and x-account-id from www.findvirtual.me", async () => {
    const res = await request(app)
      .options("/api/portfolios/mine")
      .set("Origin", "https://www.findvirtual.me")
      .set("Access-Control-Request-Method", "GET")
      .set(
        "Access-Control-Request-Headers",
        "authorization,content-type,x-account-id"
      );

    expect([200, 204]).toContain(res.status);
    expect(res.headers["access-control-allow-origin"]).toBe("https://www.findvirtual.me");
    const allowed = String(res.headers["access-control-allow-headers"] || "").toLowerCase();
    expect(allowed).toContain("authorization");
    expect(allowed).toContain("content-type");
    expect(allowed).toContain("x-account-id");
  });
});