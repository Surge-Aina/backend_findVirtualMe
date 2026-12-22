const express = require("express");
const request = require("supertest");
const corsMiddleware = require("../cors.middleware");

describe("cors.middleware preflight", () => {
  const app = express();
  app.use(corsMiddleware);
  app.get("/api/portfolios/mine", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/portfolios/:id/export", (_req, res) => {
    res.setHeader("Content-Disposition", 'attachment; filename="site-export-demo.zip"');
    res.type("application/zip").send(Buffer.from("PK", "utf8"));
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

  it("includes Content-Disposition in Access-Control-Expose-Headers for allowed origins", async () => {
    const res = await request(app)
      .get("/api/portfolios/p1/export")
      .set("Origin", "https://www.findvirtual.me");

    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("https://www.findvirtual.me");
    expect(String(res.headers["access-control-expose-headers"] || "").toLowerCase()).toContain(
      "content-disposition"
    );
    expect(res.headers["content-disposition"]).toContain("site-export-demo.zip");
  });
});