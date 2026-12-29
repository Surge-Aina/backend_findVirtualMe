function siteContentMergeHelpers() {
  return require("./siteTools.service");
}

function cloneSections(sections) {
  return (sections || []).map((section) => {
    const plain =
      section && typeof section.toObject === "function" ? section.toObject({ depopulate: true }) : section;
    const data = plain?.data;
    const clonedData =
      data && typeof data === "object" && !Array.isArray(data)
        ? JSON.parse(JSON.stringify(data))
        : data;
    return {
      ...plain,
      data: clonedData,
    };
  });
}

function applySiteContentPatchToSections({ sections, template, content }) {
  const { SiteToolsError, mergeContentIntoSection, findSection, templateSupportsSection } =
    siteContentMergeHelpers();
  for (const key of Object.keys(content)) {
    if (content[key] === undefined) continue;
    if (key === "resumeUrl") {
      const summary = findSection(sections, "summary");
      if (!summary) {
        throw new SiteToolsError(400, "validation_error", "resumeUrl is not supported for this template", {
          field: "resumeUrl",
        });
      }
      mergeContentIntoSection(summary, key, content[key], template);
      continue;
    }
    if (key === "about") {
      const target = findSection(sections, ["summary", "hero"]);
      if (!target) {
        throw new SiteToolsError(400, "validation_error", "about is not supported for this template", {
          field: "about",
        });
      }
      mergeContentIntoSection(target, key, content[key], template);
      continue;
    }
    if (key === "summary") {
      const target = findSection(sections, ["summary", "hero"]);
      if (!target) {
        throw new SiteToolsError(400, "validation_error", "summary is not supported for this template", {
          field: "summary",
        });
      }
      mergeContentIntoSection(target, key, content[key], template);
      continue;
    }
    if (!templateSupportsSection(template, key)) {
      throw new SiteToolsError(400, "validation_error", `${key} is not supported for this template`, {
        field: key,
      });
    }
    const section = findSection(sections, key);
    if (!section) {
      throw new SiteToolsError(400, "validation_error", `${key} section is missing on this site`, { field: key });
    }
    mergeContentIntoSection(section, key, content[key], template);
  }
}

function prevalidateSiteContentUpdate({ template, sections, content }) {
  const cloned = cloneSections(sections);
  applySiteContentPatchToSections({ sections: cloned, template, content });
}

module.exports = {
  cloneSections,
  applySiteContentPatchToSections,
  prevalidateSiteContentUpdate,
};
