const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const portfolioEditLogRoutes = require("../../portfolio-edit-log.routes");
const portfolioRoute = require("../../../../legacy/project-manager/routes/portfolioRoute");
const PortfolioEditLog = require("../../../../shared/models/portfolioLogs/PortfolioEditLog");
const User = require("../../../../shared/models/User");
const {
  editLogIpLimit,
  pmContactIpLimit,
} = require("../../../../shared/middleware/publicEditLogPmContact");

jest.mock("../../../../modules/contact/contactMeForm.controller", () => ({
  submitContact: jest.fn((req, res) => {
    res.status(201).json({ ok: true, body: req.body });
  }),
}));

const submitContact = require("../../../../modules/contact/contactMeForm.controller").submitContact;

const editApp = express();
editApp.use(express.json());
editApp.use("/api/portfolios/edit-log", portfolioEditLogRoutes);

const pmApp = express();
pmApp.use(express.json());
pmApp.use("/portfolio", portfolioRoute);

const FLAG = "FEATURE_PUBLIC_EDITLOG_PM_CONTACT_HARDENING_ENABLED";
const flagSnapshot = process.env[FLAG];
const PORTFOLIO_ID = "507f1f77bcf86cd799439011";

function buildMouseInfo(count) {
  const events = [];
  for (let i = 0; i < count; i += 1) {
    events.push({
      x: i % 400,
      y: i % 300,
      event: "move",
      element: "div#editor",
      timestamp: new Date().toISOString(),
    });
  }
  return events;
}

function onboardingEditLogBody(overrides = {}) {
  return {
    userId: "anonymous_pre_login_1",
    name: null,
    email: null,
    portfolioID: null,
    portfolioType: "projectManager",
    action: "created",
    sessionId: "session_synthetic",
    mouseInfo: buildMouseInfo(1000),
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

describe("public edit log and PM contact hardening", () => {
  let ownerToken;
  let ownerId;

  beforeEach(async () => {
    await Promise.all([editLogIpLimit?.reset?.(), pmContactIpLimit?.reset?.()]);
    submitContact.mockClear();
    const stamp = `${Date.now()}_${Math.random()}`;
    const owner = await User.create({
      email: `owner_${stamp}@example.test`,
      username: `owner_${stamp}`,
      password: "password123",
      userKey: `key_${stamp}`,
      practiceId: `practice_${stamp}`,
      role: "user",
    });
    ownerId = String(owner._id);
    ownerToken = jwt.sign({ id: owner._id }, process.env.JWT_SECRET, { expiresIn: "1h" });
  });

  afterEach(async () => {
    await PortfolioEditLog.deleteMany({});
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
    await Promise.all([editLogIpLimit?.reset?.(), pmContactIpLimit?.reset?.()]);
  });

  it("flag off: edit log POST still returns full log document", async () => {
    delete process.env[FLAG];
    const res = await request(editApp)
      .post("/api/portfolios/edit-log")
      .send({ userId: "legacy_user", portfolioType: "handyman" });
    expect(res.status).toBe(201);
    expect(res.body.log.email).toBeUndefined();
    expect(res.body.log.userId).toBe("legacy_user");
    expect(res.body.log._id).toBeDefined();
  });

  it("flag off: PM contact skips validation middleware", async () => {
    delete process.env[FLAG];
    const res = await request(pmApp).post("/portfolio/contact").send({ email: "bad" });
    expect(res.status).toBe(201);
    expect(submitContact).toHaveBeenCalled();
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("accepts frontend-shaped anonymous edit log with null optionals and 1000 mouse events", async () => {
      const res = await request(editApp)
        .post("/api/portfolios/edit-log")
        .send(onboardingEditLogBody());
      expect(res.status).toBe(201);
      expect(res.body.log).toEqual(
        expect.objectContaining({ _id: expect.any(String) })
      );
      expect(res.body.log.email).toBeUndefined();
      expect(res.body.log.name).toBeUndefined();
      const saved = await PortfolioEditLog.findById(res.body.log._id);
      expect(saved.mouseInfo).toHaveLength(1000);
      expect(saved.name).toBeNull();
    });

    it("stores authenticated user id instead of client-supplied userId", async () => {
      const res = await request(editApp)
        .post("/api/portfolios/edit-log")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send(
          onboardingEditLogBody({
            userId: "attacker_other_user",
            mouseInfo: buildMouseInfo(2),
          })
        );
      expect(res.status).toBe(201);
      const saved = await PortfolioEditLog.findById(res.body.log._id);
      expect(saved.userId).toBe(ownerId);
      expect(saved.userId).not.toBe("attacker_other_user");
    });

    it("rejects invalid portfolio id and object fields before write", async () => {
      const evil = { nested: "secret@example.test" };
      const res = await request(editApp)
        .post("/api/portfolios/edit-log")
        .send(
          onboardingEditLogBody({
            portfolioID: "not-an-id",
            mouseInfo: buildMouseInfo(1),
          })
        );
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain("secret@example.test");
      expect(await PortfolioEditLog.countDocuments()).toBe(0);

      const res2 = await request(editApp)
        .post("/api/portfolios/edit-log")
        .send(onboardingEditLogBody({ email: evil }));
      expect(res2.status).toBe(400);
      expect(await PortfolioEditLog.countDocuments()).toBe(0);
    });

    it("returns 429 after 120 edit log posts from one IP", async () => {
      const payload = onboardingEditLogBody({ mouseInfo: buildMouseInfo(1) });
      for (let i = 0; i < 120; i += 1) {
        const res = await request(editApp)
          .post("/api/portfolios/edit-log")
          .send({ ...payload, sessionId: `s_${i}` });
        expect(res.status).toBe(201);
      }
      const blocked = await request(editApp).post("/api/portfolios/edit-log").send(payload);
      expect(blocked.status).toBe(429);
    });

    it("rejects invalid PM contact before submitContact runs", async () => {
      const contact = {
        name: "Pat Example",
        email: "visitor@example.test",
        message: "Synthetic hello",
        portfolioId: PORTFOLIO_ID,
      };
      const bad = await request(pmApp)
        .post("/portfolio/contact")
        .send({ ...contact, email: "not-email" });
      expect(bad.status).toBe(400);
      expect(submitContact).not.toHaveBeenCalled();
    });

    it("returns 429 after 20 PM contact posts from one IP", async () => {
      const contact = {
        name: "Pat Example",
        email: "visitor@example.test",
        message: "Synthetic hello",
        portfolioId: PORTFOLIO_ID,
      };
      for (let i = 0; i < 20; i += 1) {
        const res = await request(pmApp).post("/portfolio/contact").send(contact);
        expect(res.status).toBe(201);
      }
      const blocked = await request(pmApp).post("/portfolio/contact").send(contact);
      expect(blocked.status).toBe(429);
    });
  });
});