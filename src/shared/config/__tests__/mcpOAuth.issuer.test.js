const { publicApiBaseUrl, mcpOAuthIssuer } = require("../mcpOAuth");

describe("mcpOAuth issuer", () => {
  const savedBase = process.env.PUBLIC_API_BASE_URL;
  const savedIssuer = process.env.MCP_OAUTH_ISSUER_URL;

  afterEach(() => {
    if (savedBase === undefined) delete process.env.PUBLIC_API_BASE_URL;
    else process.env.PUBLIC_API_BASE_URL = savedBase;
    if (savedIssuer === undefined) delete process.env.MCP_OAUTH_ISSUER_URL;
    else process.env.MCP_OAUTH_ISSUER_URL = savedIssuer;
    jest.resetModules();
  });

  it("strips trailing slashes from the OAuth issuer", () => {
    process.env.MCP_OAUTH_ISSUER_URL = "https://api.example.com///";
    jest.resetModules();
    const cfg = require("../mcpOAuth");
    expect(cfg.publicApiBaseUrl()).toBe("https://api.example.com");
    expect(cfg.mcpOAuthIssuer()).toBe("https://api.example.com");
    expect(cfg.mcpOAuthIssuer()).not.toMatch(/\/$/);
  });

  it("matches publicApiBaseUrl()", () => {
    process.env.PUBLIC_API_BASE_URL = "https://backend.test/";
    jest.resetModules();
    const cfg = require("../mcpOAuth");
    expect(cfg.mcpOAuthIssuer()).toBe(cfg.publicApiBaseUrl());
  });
});