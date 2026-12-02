const { spawnSync } = require("child_process");
const mongoose = require("mongoose");
const path = require("path");
const User = require("../../src/shared/models/User");
const Portfolio = require("../../src/modules/portfolios/models/Portfolio");

const SCRIPT = path.join(__dirname, "..", "migrateAccountTeams.js");
const OWNER_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439011");

function testMongoUri() {
  const client = mongoose.connection.getClient();
  return client?.s?.url;
}

function runScript(extraArgs = []) {
  return spawnSync(process.execPath, [SCRIPT, ...extraArgs], {
    env: {
      ...process.env,
      MONGODB_URI: testMongoUri(),
      ACCOUNT_TEAMS_ENABLED: "true",
    },
    encoding: "utf8",
  });
}

function parseScriptStdout(stdout) {
  const text = String(stdout || "");
  const start = text.lastIndexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`migrate script stdout missing JSON: ${stdout}`);
  }
  return JSON.parse(text.slice(start, end + 1));
}

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

describe("migrateAccountTeams.js", () => {
  it("dry-run completes without casting placeholder account ids", async () => {
    const email = `migrate_dry_${nonce()}@example.test`;
    await User.findOneAndUpdate(
      { _id: OWNER_ID },
      {
        username: `mig_${nonce()}`,
        email,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true }
    );

    await Portfolio.create({
      owner: OWNER_ID,
      template: "agent",
      title: "Migrate me",
      slug: `mig-${nonce()}`,
      sections: [],
    });

    const result = runScript();
    expect(result.status).toBe(0);

    const parsed = parseScriptStdout(result.stdout);
    expect(parsed.mode).toBe("dry-run");
    expect(parsed.accountsCreated).toBeGreaterThanOrEqual(1);
    expect(parsed.portfoliosLinked).toBeGreaterThanOrEqual(1);
    expect(result.stderr).not.toMatch(/Cast to ObjectId/i);

    const stillUnlinked = await Portfolio.countDocuments({ owner: OWNER_ID, account: null });
    expect(stillUnlinked).toBeGreaterThanOrEqual(1);
  });
});