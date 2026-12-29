const { z } = require("zod");
const { isMcpProfileSectionEditEnabled } = require("../../shared/config/mcpProfileSectionEdit");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const profileSectionEditService = require("./profileSectionEdit.service");

function registerProfileSectionEditMcpTools(server, auth, { onlySiteId }) {
  if (!isMcpProfileSectionEditEnabled() || !isSiteDraftsEnabled()) return;

  const hasScope = (scope) => (auth.key?.scopes || []).includes(scope);

  server.registerTool(
    "update_site_profile_section",
    {
      description:
        "Patch one profile section on the site draft (caseStudy, certifications, languages, process, or testimonials).",
      inputSchema: {
        siteId: z.string(),
        sectionId: z.string(),
        fields: z.record(z.unknown()),
      },
    },
    async ({ siteId, sectionId, fields }) => {
      if (!hasScope("sites:write")) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "insufficient_scope",
                requiredScope: "sites:write",
              }),
            },
          ],
        };
      }
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await profileSectionEditService.updateSiteProfileSection({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          sectionId,
          fields: fields || {},
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (
          err instanceof profileSectionEditService.ProfileSectionEditError &&
          err.code === "not_found"
        ) {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        const code = err.code || "internal_error";
        const message = err.message || "Request failed";
        const payload = { code, message };
        if (err.details && typeof err.details === "object") payload.details = err.details;
        return { isError: true, content: [{ type: "text", text: JSON.stringify(payload) }] };
      }
    }
  );

  server.registerTool(
    "add_site_profile_section",
    {
      description:
        "Add a profile section to the site draft (caseStudy, certifications, or languages).",
      inputSchema: {
        siteId: z.string(),
        type: z.string(),
        position: z.number().int().min(0).optional(),
        fields: z.record(z.unknown()).optional(),
      },
    },
    async ({ siteId, type, position, fields }) => {
      if (!hasScope("sites:write")) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "insufficient_scope",
                requiredScope: "sites:write",
              }),
            },
          ],
        };
      }
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await profileSectionEditService.addSiteProfileSection({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          type,
          position,
          fields: fields || {},
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (
          err instanceof profileSectionEditService.ProfileSectionEditError &&
          err.code === "not_found"
        ) {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        const code = err.code || "internal_error";
        const message = err.message || "Request failed";
        const payload = { code, message };
        if (err.details && typeof err.details === "object") payload.details = err.details;
        return { isError: true, content: [{ type: "text", text: JSON.stringify(payload) }] };
      }
    }
  );
}

module.exports = {
  registerProfileSectionEditMcpTools,
};