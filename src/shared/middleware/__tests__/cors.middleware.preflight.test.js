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
  app.get("/api/admin/orgs/:orgId/accounting/export.csv", (_req, res) => {
    res.setHeader("Content-Disposition", 'attachment; filename="ledger-2026-12-23.csv"');
    res.setHeader("X-Export-Truncated", "true");
    res.type("text/csv").send("id,currency\n");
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

  it("includes Content-Disposition and X-Export-Truncated in Access-Control-Expose-Headers", async () => {
    const exportRes = await request(app)
      .get("/api/portfolios/p1/export")
      .set("Origin", "https://www.findvirtual.me");

    expect(exportRes.status).toBe(200);
    expect(exportRes.headers["access-control-allow-origin"]).toBe("https://www.findvirtual.me");
    const exposedZip = String(exportRes.headers["access-control-expose-headers"] || "").toLowerCase();
    expect(exposedZip).toContain("content-disposition");
    expect(exposedZip).toContain("x-export-truncated");
    expect(exportRes.headers["content-disposition"]).toContain("site-export-demo.zip");

    const csvRes = await request(app)
      .get("/api/admin/orgs/org1/accounting/export.csv")
      .set("Origin", "https://www.findvirtual.me");

    expect(csvRes.status).toBe(200);
    const exposedCsv = String(csvRes.headers["access-control-expose-headers"] || "").toLowerCase();
    expect(exposedCsv).toContain("content-disposition");
    expect(exposedCsv).toContain("x-export-truncated");
    expect(csvRes.headers["x-export-truncated"]).toBe("true");
  });

  it("allows preflight from www.findvirtual.me for accounting export GET", async () => {
    const res = await request(app)
      .options("/api/admin/orgs/org1/accounting/export.csv")
      .set("Origin", "https://www.findvirtual.me")
      .set("Access-Control-Request-Method", "GET")
      .set("Access-Control-Request-Headers", "authorization");

    expect([200, 204]).toContain(res.status);
    expect(res.headers["access-control-allow-origin"]).toBe("https://www.findvirtual.me");
  });
});