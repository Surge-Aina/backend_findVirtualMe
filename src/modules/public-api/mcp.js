const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { z } = require("zod");
const express = require("express");
const { authenticateMcpRequest } = require("./mcpAuth.middleware");
const { publicApiRateLimit } = require("./rateLimit");
const sitesService = require("./sites.service");
const leadsService = require("./leads.service");
const { listEndpoints } = require("./webhook.service");
const componentService = require("../portfolios/component.service");
const siteTools = require("./siteTools.service");
const { isMcpSiteToolsEnabled } = require("../../shared/config/mcpSiteTools");
const { isFeatureVersionDiffEnabled } = require("../../shared/config/featureVersionDiff");
const { isMcpDomainToolsEnabled } = require("../../shared/config/mcpDomainTools");
const { isMcpOnboardingToolsEnabled } = require("../../shared/config/mcpOnboardingTools");
const { isMcpAccountLimitsEnabled } = require("../../shared/config/mcpAccountLimits");
const { isMcpCatalogToolsEnabled } = require("../../shared/config/mcpCatalogTools");
const { isMcpReadinessToolEnabled } = require("../../shared/config/mcpReadinessTool");
const { isMcpLayoutToolsEnabled } = require("../../shared/config/mcpLayoutTools");
const { registerLayoutMcpTools } = require("./layoutTools");
const { isMcpDesignEditEnabled } = require("../../shared/config/mcpDesignEdit");
const { registerDesignEditMcpTools } = require("./designEditTools");
const { isMcpSectionCatalogWritesEnabled } = require("../../shared/config/mcpSectionCatalogWrites");
const { registerSectionCatalogMcpTools } = require("./sectionCatalogTools");
const { isMcpCoreSectionEditEnabled } = require("../../shared/config/mcpCoreSectionEdit");
const { registerCoreSectionEditMcpTools } = require("./coreSectionEditTools");
const { registerBusinessSectionEditMcpTools } = require("./businessSectionEditTools");
const { isMcpMediaSectionEditEnabled } = require("../../shared/config/mcpMediaSectionEdit");
const { registerMediaSectionEditMcpTools } = require("./mediaSectionEditTools");
const { isMcpProfileSectionEditEnabled } = require("../../shared/config/mcpProfileSectionEdit");
const { registerProfileSectionEditMcpTools } = require("./profileSectionEditTools");
const { isMcpThemePatchEnabled } = require("../../shared/config/mcpThemePatch");
const { registerThemePatchMcpTools } = require("./themePatchTools");
const { isMcpSiteDesignSettingsEnabled } = require("../../shared/config/mcpSiteDesignSettings");
const { registerSiteDesignMcpTools } = require("./siteDesignTools");
const { toPublicSite } = require("./siteView");
const { isMcpWebhookInspectEnabled } = require("../../shared/config/mcpWebhookInspect");
const accountLimitsService = require("./accountLimits.service");
const catalogToolsService = require("./catalogTools.service");
const webhookInspectService = require("./webhookInspect.service");
const { WebhookError } = require("./webhook.service");
const { decodeCursor } = require("./cursor");
const domainToolsService = require("./domainTools.service");
const portfolioService = require("../portfolios/portfolio.service");
const { registerSectionDetailMcpTool } = require("./sectionDetailTools");
const { isMcpSectionDetailEnabled } = require("../../shared/config/mcpSectionDetail");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const {
  validateMcpToolCallRawInput,
  mcpJsonRpcRawInputErrorResponse,
} = require("./mcpRawToolInput");
const { isMcpSafeResponsesEnabled } = require("../../shared/config/mcpSafeResponses");
const {
  scrubMcpVersionPayload,
  scrubMcpDiffPayload,
  mcpToolErrorPayload,
} = require("./mcpSafeResponses");
const { scrubMcpSiteToolsResponse } = require("./mcpContentScrub");

function textResult(value) {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function siteToolsTextResult(value) {
  return textResult(scrubMcpSiteToolsResponse(value));
}

function scopeError(scope) {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ code: "insufficient_scope", requiredScope: scope }) }],
  };
}

function hasScope(auth, scope) {
  return (auth.key?.scopes || []).includes(scope);
}

function installedSiteId(auth) {
  if (auth?.authType !== "oauth" || !auth.siteId) return null;
  return String(auth.siteId);
}

function toolErrorPayload(err) {
  return mcpToolErrorPayload(err);
}

function publicSiteUrl(publicSite) {
  if (!publicSite?.published) return null;
  if (publicSite.hostname) return `https://${publicSite.hostname}`;
  const active = (publicSite.domains || []).find((entry) => entry.status === "active");
  if (active?.domain) return `https://${active.domain}`;
  return null;
}

async function enrichPublishSitePayload(ownerId, siteId, data) {
  const visibility =
    typeof data?.visibility === "string" ? data.visibility : "private";
  let slug = typeof data?.slug === "string" ? data.slug.trim() : "";
  if (!slug) {
    const loaded = await portfolioService.getPortfolio(siteId);
    slug = typeof loaded?.slug === "string" ? loaded.slug.trim().toLowerCase() : "";
  }
  const portfolio = {
    _id: siteId,
    slug,
    visibility,
    title: "",
    template: null,
  };
  const domains = (await sitesService.loadDomains(ownerId, [siteId])).get(String(siteId)) || [];
  const publicSite = toPublicSite(portfolio, domains);
  return {
    ...data,
    url: publicSiteUrl(publicSite),
    hostname: publicSite.hostname,
    domains: publicSite.domains,
  };
}

function registerTools(server, auth) {
  const ownerId = auth.user._id;
  const onlySiteId = installedSiteId(auth);

  if (isMcpOnboardingToolsEnabled()) {
    server.registerTool(
      "list_sites",
      {
        description: "List websites owned by the authenticated account.",
        inputSchema: {
          limit: z.number().int().min(1).max(100).optional(),
          cursor: z.string().optional(),
        },
      },
      async ({ limit, cursor }) => {
        if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
        let decodedCursor = null;
        if (cursor && !onlySiteId) {
          try {
            decodedCursor = decodeCursor(cursor);
          } catch (err) {
            return toolErrorPayload(err);
          }
        }
        const page = await sitesService.listSites({
          ownerId,
          limit: limit || 20,
          cursor: decodedCursor,
          onlySiteId,
        });
        return textResult({ sites: page.sites, hasMore: page.hasMore, nextCursor: page.nextCursor });
      }
    );
  } else {
    server.registerTool(
      "list_sites",
      {
        description: "List websites owned by the authenticated account.",
        inputSchema: { limit: z.number().int().min(1).max(100).optional() },
      },
      async ({ limit }) => {
        if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
        const page = await sitesService.listSites({
          ownerId,
          limit: limit || 20,
          cursor: null,
          onlySiteId,
        });
        return textResult({ sites: page.sites, hasMore: page.hasMore, nextCursor: page.nextCursor });
      }
    );
  }

  server.registerTool(
    "get_site",
    {
      description: "Fetch one website owned by the authenticated account.",
      inputSchema: { siteId: z.string() },
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      const site = await sitesService.getSite({ ownerId, siteId });
      if (!site) return { isError: true, content: [{ type: "text", text: "not_found" }] };
      return textResult(site);
    }
  );

  server.registerTool(
    "get_business_profile",
    {
      description: "Read the published business profile for an owned site.",
      inputSchema: { siteId: z.string().optional() },
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "profile:read")) return scopeError("profile:read");
      if (onlySiteId && siteId && String(siteId) !== onlySiteId) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      const profile = await sitesService.getBusinessProfile({
        ownerId,
        siteId: onlySiteId || siteId,
      });
      if (!profile) return { isError: true, content: [{ type: "text", text: "not_found" }] };
      return textResult(profile);
    }
  );

  server.registerTool(
    "get_lead",
    {
      description: "Fetch one lead captured on a site owned by the authenticated account. The email is exactly as submitted.",
      inputSchema: { leadId: z.string() },
    },
    async ({ leadId }) => {
      if (!hasScope(auth, "leads:read")) return scopeError("leads:read");
      const lead = await leadsService.getLead({
        ownerId,
        leadId,
        siteId: auth.siteId || null,
      });
      if (!lead) return { isError: true, content: [{ type: "text", text: "not_found" }] };
      return textResult(lead);
    }
  );

  server.registerTool(
    "list_components",
    {
      description:
        "List reusable feature components available for a site's template (requires FEATURE_COMPONENTS_ENABLED).",
      inputSchema: { siteId: z.string() },
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const listed = await componentService.listAvailableComponents({
          ownerId,
          siteId,
          audience: "mcp",
        });
        if (!listed) return { isError: true, content: [{ type: "text", text: "not_found" }] };
        return textResult(listed);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "add_component",
    {
      description:
        "Add a feature component to the site draft (requires SITE_DRAFTS_ENABLED and sites:write).",
      inputSchema: {
        siteId: z.string(),
        type: z.string(),
        props: z.record(z.unknown()).optional(),
        order: z.number().int().min(0).optional(),
      },
    },
    async ({ siteId, type, props, order }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const result = await componentService.addComponent(
          componentService.buildExternalWriteContext(auth, siteId, { fromMcpTool: true }),
          { type, props, order }
        );
        return textResult(result);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "update_component",
    {
      description: "Update a feature component section in the site draft.",
      inputSchema: {
        siteId: z.string(),
        sectionId: z.string(),
        props: z.record(z.unknown()),
      },
    },
    async ({ siteId, sectionId, props }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const result = await componentService.updateComponent(
          componentService.buildExternalWriteContext(auth, siteId, { fromMcpTool: true }),
          { sectionId, props }
        );
        return textResult(result);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "remove_component",
    {
      description: "Remove a feature component section from the site draft.",
      inputSchema: { siteId: z.string(), sectionId: z.string() },
    },
    async ({ siteId, sectionId }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const result = await componentService.removeComponent(
          componentService.buildExternalWriteContext(auth, siteId, { fromMcpTool: true }),
          { sectionId }
        );
        return textResult(result);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "reorder_components",
    {
      description: "Reorder feature component sections within the site draft.",
      inputSchema: {
        siteId: z.string(),
        sectionIds: z.array(z.string()).min(1),
      },
    },
    async ({ siteId, sectionIds }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const result = await componentService.reorderComponents(
          componentService.buildExternalWriteContext(auth, siteId, { fromMcpTool: true }),
          { sectionIds }
        );
        return textResult(result);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "list_webhooks",
    {
      description: "List webhook subscriptions for the authenticated account. Secrets are omitted.",
      inputSchema: {},
    },
    async () => {
      if (!hasScope(auth, "webhooks:write")) return scopeError("webhooks:write");
      const data = await listEndpoints(ownerId, { installationId: auth.installationId || null });
      return textResult({ webhooks: data });
    }
  );

  if (isMcpWebhookInspectEnabled()) {
    registerWebhookInspectTools(server, auth, { ownerId });
  }

  if (isMcpSiteToolsEnabled()) {
    registerSiteTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpDomainToolsEnabled()) {
    registerDomainTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpOnboardingToolsEnabled()) {
    registerOnboardingReadTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpAccountLimitsEnabled()) {
    registerAccountLimitsTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpCatalogToolsEnabled()) {
    registerCatalogTools(server, auth);
  }

  if (isMcpReadinessToolEnabled()) {
    registerReadinessTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpSectionDetailEnabled()) {
    registerSectionDetailMcpTool(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpLayoutToolsEnabled() && isSiteDraftsEnabled()) {
    registerLayoutMcpTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpDesignEditEnabled() && isSiteDraftsEnabled()) {
    registerDesignEditMcpTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpSectionCatalogWritesEnabled() && isSiteDraftsEnabled()) {
    registerSectionCatalogMcpTools(server, auth, { ownerId, onlySiteId });
  }

  if (isMcpCoreSectionEditEnabled() && isSiteDraftsEnabled()) {
    registerCoreSectionEditMcpTools(server, auth, { ownerId, onlySiteId });
  }

  registerBusinessSectionEditMcpTools(server, auth, { onlySiteId });

  if (isMcpMediaSectionEditEnabled() && isSiteDraftsEnabled()) {
    registerMediaSectionEditMcpTools(server, auth, { onlySiteId });
  }

  if (isMcpProfileSectionEditEnabled() && isSiteDraftsEnabled()) {
    registerProfileSectionEditMcpTools(server, auth, { onlySiteId });
  }

  if (isMcpThemePatchEnabled() && isSiteDraftsEnabled()) {
    registerThemePatchMcpTools(server, auth, { ownerId, onlySiteId });
  }

  registerSiteDesignMcpTools(server, auth, { ownerId, onlySiteId });
}

const READ_ONLY_TOOL_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false };

function registerOnboardingReadTools(server, auth, ctx) {
  const { ownerId, onlySiteId } = ctx;

  server.registerTool(
    "get_site_status",
    {
      description:
        "Read publish and draft status for an owned site (no page content or contact fields).",
      inputSchema: { siteId: z.string() },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.getSiteStatus({ ownerId, siteId });
        return textResult(data);
      } catch (err) {
        if (err instanceof siteTools.SiteToolsError && err.code === "not_found") {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "list_site_sections",
    {
      description:
        "List section metadata for an owned site (id, type, order, visibility, component id, title). No section body or contact fields.",
      inputSchema: { siteId: z.string() },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.listSiteSections({ ownerId, siteId, onlySiteId });
        return textResult(data);
      } catch (err) {
        if (err instanceof siteTools.SiteToolsError && err.code === "not_found") {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        return toolErrorPayload(err);
      }
    }
  );
}

function registerWebhookInspectTools(server, auth, ctx) {
  const { ownerId } = ctx;
  const installationId = auth.installationId || null;

  server.registerTool(
    "list_webhook_event_types",
    {
      description:
        "List supported outbound webhook event names and short static descriptions (read-only; no payloads or secrets).",
      inputSchema: {},
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      if (!hasScope(auth, "webhooks:write")) return scopeError("webhooks:write");
      return textResult(webhookInspectService.listWebhookEventTypesForMcp());
    }
  );

  server.registerTool(
    "list_webhook_deliveries",
    {
      description:
        "List recent delivery metadata for an owned webhook endpoint (no payload, URL secrets, or signing secrets).",
      inputSchema: {
        endpointId: z.string(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ endpointId, limit }) => {
      if (!hasScope(auth, "webhooks:write")) return scopeError("webhooks:write");
      try {
        const deliveries = await webhookInspectService.listWebhookDeliveriesForMcp({
          userId: ownerId,
          endpointId,
          installationId,
          limit,
        });
        return textResult({ deliveries });
      } catch (err) {
        if (err instanceof WebhookError && err.status === 404) {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        return toolErrorPayload(err);
      }
    }
  );
}

function registerReadinessTools(server, auth, ctx) {
  const { ownerId, onlySiteId } = ctx;

  server.registerTool(
    "validate_site_readiness",
    {
      description:
        "Run read-only publish-readiness checks for an owned site (static hints only; no section bodies or contact data).",
      inputSchema: { siteId: z.string() },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.validateSiteReadiness({
          userId: ownerId,
          siteId,
          onlySiteId,
        });
        return textResult(data);
      } catch (err) {
        if (err instanceof siteTools.SiteToolsError && err.code === "not_found") {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        return toolErrorPayload(err);
      }
    }
  );
}

function registerCatalogTools(server, auth) {
  server.registerTool(
    "list_themes",
    {
      description:
        "List preset agent theme ids and the default theme (catalog only; no site or account data).",
      inputSchema: {},
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      return textResult(catalogToolsService.listThemes());
    }
  );

  server.registerTool(
    "list_templates",
    {
      description:
        "List unified site template ids with labels and default block types (catalog only; no site data).",
      inputSchema: {},
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      return textResult(catalogToolsService.listTemplates());
    }
  );
}

function registerAccountLimitsTools(server, auth, ctx) {
  const { ownerId } = ctx;

  server.registerTool(
    "get_account_limits",
    {
      description:
        "Read portfolio count and plan limits for the authenticated account (no site IDs, contact fields, or billing identifiers).",
      inputSchema: {},
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      try {
        const data = await accountLimitsService.getAccountLimits(ownerId);
        return textResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );
}

function registerDomainTools(server, auth, ctx) {
  const { ownerId, onlySiteId } = ctx;

  server.registerTool(
    "list_domains",
    {
      description: "List custom domains attached to websites owned by the authenticated account.",
      inputSchema: { siteId: z.string().optional() },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      if (onlySiteId && siteId && String(siteId) !== onlySiteId) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      const data = await domainToolsService.listDomains({
        ownerId,
        onlySiteId,
        siteId: siteId || null,
      });
      return textResult(data);
    }
  );

  server.registerTool(
    "get_domain_status",
    {
      description:
        "Read DNS setup status and instructions for a custom domain on an owned website (read-only).",
      inputSchema: { domain: z.string().min(1).max(253) },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ domain }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      const status = await domainToolsService.getDomainStatus({
        ownerId,
        onlySiteId,
        domain,
      });
      if (!status) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      return textResult(status);
    }
  );
}

function registerSiteTools(server, auth, ctx) {
  const { ownerId, onlySiteId } = ctx;

  server.registerTool(
    "create_site",
    {
      description:
        "Create a new site from a unified template (projectManager, dataScientist, agent, healthcare, handyman).",
      inputSchema: {
        template: z.string(),
        title: z.string().optional(),
      },
    },
    async ({ template, title }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId) {
        return toolErrorPayload(
          new siteTools.SiteToolsError(
            403,
            "forbidden",
            "Site-scoped tokens cannot create new sites"
          )
        );
      }
      try {
        const data = await siteTools.createSite({ ownerId, template, title });
        return siteToolsTextResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "get_site_content",
    {
      description: "Read editable core sections for an owned site (summary, about, experience, skills, projects, education, contact, resumeUrl).",
      inputSchema: { siteId: z.string() },
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.getSiteContent({ ownerId, siteId });
        return siteToolsTextResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "update_site_content",
    {
      description: "Update core site sections on the working draft (validated per template).",
      inputSchema: {
        siteId: z.string(),
        content: z.record(z.unknown()),
      },
    },
    async ({ siteId, content }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.updateSiteContent({
          ownerId,
          siteId,
          content,
          source: "mcp",
        });
        return siteToolsTextResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "update_site_settings",
    {
      description: "Update site title, slug, visibility, and theme tokens when supported.",
      inputSchema: {
        siteId: z.string(),
        settings: z.record(z.unknown()),
      },
    },
    async ({ siteId, settings }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.updateSiteSettings({
          ownerId,
          siteId,
          settings,
          source: "mcp",
        });
        return siteToolsTextResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "submit_for_publish",
    {
      description: "Mark the site draft as pending owner approval before going live.",
      inputSchema: { siteId: z.string() },
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.submitForPublish({ ownerId, siteId, source: "mcp" });
        return textResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  server.registerTool(
    "publish_site",
    {
      description: "Publish the approved site draft (owner token with sites:write).",
      inputSchema: { siteId: z.string() },
    },
    async ({ siteId }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        let data = await siteTools.publishSite({ ownerId, siteId });
        if (isMcpSiteDesignSettingsEnabled()) {
          data = await enrichPublishSitePayload(ownerId, siteId, data);
        }
        return textResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  if (isMcpOnboardingToolsEnabled()) {
    server.registerTool(
      "list_versions",
      {
        description: "List saved version history for an owned site (newest first).",
        inputSchema: {
          siteId: z.string(),
          limit: z.number().int().min(1).max(100).optional(),
        },
      },
      async ({ siteId, limit }) => {
        if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
        if (onlySiteId && onlySiteId !== String(siteId)) {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        try {
          const data = await siteTools.listSiteVersions({ ownerId, siteId, limit });
          return textResult(data);
        } catch (err) {
          return toolErrorPayload(err);
        }
      }
    );
  } else {
    server.registerTool(
      "list_versions",
      {
        description: "List saved version history for an owned site (newest first).",
        inputSchema: { siteId: z.string() },
      },
      async ({ siteId }) => {
        if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
        if (onlySiteId && onlySiteId !== String(siteId)) {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        try {
          const data = await siteTools.listSiteVersions({ ownerId, siteId });
          return textResult(data);
        } catch (err) {
          return toolErrorPayload(err);
        }
      }
    );
  }

  server.registerTool(
    "revert_version",
    {
      description: "Load a historical version into the working draft without publishing.",
      inputSchema: {
        siteId: z.string(),
        versionNumber: z.number().int().min(1),
      },
    },
    async ({ siteId, versionNumber }) => {
      if (!hasScope(auth, "sites:write")) return scopeError("sites:write");
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await siteTools.revertSiteVersion({
          ownerId,
          siteId,
          versionNumber,
          source: "mcp",
        });
        return textResult(data);
      } catch (err) {
        return toolErrorPayload(err);
      }
    }
  );

  if (isFeatureVersionDiffEnabled()) {
    server.registerTool(
      "get_version",
      {
        description: "Load a saved portfolio version snapshot for an owned site.",
        inputSchema: {
          siteId: z.string(),
          versionNumber: z.number().int().min(1),
        },
      },
      async ({ siteId, versionNumber }) => {
        if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
        if (onlySiteId && onlySiteId !== String(siteId)) {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        try {
          const data = await siteTools.getSiteVersion({ ownerId, siteId, versionNumber });
          const payload = isMcpSafeResponsesEnabled() ? scrubMcpVersionPayload(data) : data;
          return textResult(payload);
        } catch (err) {
          return toolErrorPayload(err);
        }
      }
    );

    server.registerTool(
      "diff_versions",
      {
        description:
          "Diff a saved version against the working draft, published site, or another version number.",
        inputSchema: {
          siteId: z.string(),
          versionNumber: z.number().int().min(1),
          against: z.string().optional(),
        },
      },
      async ({ siteId, versionNumber, against }) => {
        if (!hasScope(auth, "sites:read")) return scopeError("sites:read");
        if (onlySiteId && onlySiteId !== String(siteId)) {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        try {
          const data = await siteTools.diffSiteVersions({
            ownerId,
            siteId,
            versionNumber,
            against: against || "draft",
          });
          const payload = isMcpSafeResponsesEnabled() ? scrubMcpDiffPayload(data) : data;
          return textResult(payload);
        } catch (err) {
          return toolErrorPayload(err);
        }
      }
    );
  }
}

async function handleMcp(req, res) {
  const rawInputError = validateMcpToolCallRawInput(req.body);
  if (rawInputError) {
    res.status(200).json(mcpJsonRpcRawInputErrorResponse(req.body, rawInputError));
    return;
  }

  const server = new McpServer({ name: "findvirtualme", version: "1.0.0" });
  registerTools(server, req.publicApi);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (_err) {
    console.error("mcp_request_error");
    if (!res.headersSent) res.status(500).json({ error: { code: "internal_error", message: "Internal server error" } });
  } finally {
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
  }
}

function mountMcp(app) {
  const router = express.Router();
  router.get("/", (_req, res) => {
    res
      .status(405)
      .set("Allow", "POST")
      .json({
        error: { code: "method_not_allowed", message: "MCP requests must use POST" },
      });
  });
  router.post("/", authenticateMcpRequest, publicApiRateLimit, handleMcp);
  app.use("/api/mcp", router);
}

module.exports = {
  mountMcp,
};
