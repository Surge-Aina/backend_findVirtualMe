const {
  isPublicTestimonialApproved,
  publicTestimonialsFromList,
  redactPublicPortfolioDocument,
  scrubPublicTestimonialEntry,
} = require("../publicTestimonials");

describe("publicTestimonials", () => {
  it("drops unapproved and pending entries", () => {
    expect(isPublicTestimonialApproved({ name: "A" })).toBe(true);
    expect(isPublicTestimonialApproved({ name: "B", approved: false })).toBe(false);
    expect(isPublicTestimonialApproved({ name: "C", pending: true })).toBe(false);
    expect(isPublicTestimonialApproved({ name: "D", isApproved: false })).toBe(false);
  });

  it("strips submitter contact and moderation fields", () => {
    const out = scrubPublicTestimonialEntry({
      name: "Pat",
      quote: "Great",
      email: "pat@example.test",
      phone: "555-0100",
      approved: true,
      pending: false,
    });
    expect(out).toEqual({ name: "Pat", quote: "Great" });
  });

  it("redacts unified portfolio testimonial sections for public viewers", () => {
    const portfolio = redactPublicPortfolioDocument({
      sections: [
        {
          type: "testimonials",
          data: {
            items: [
              { name: "Ok", quote: "Yes", email: "ok@example.test" },
              { name: "No", quote: "Hidden", approved: false, email: "no@example.test" },
            ],
          },
        },
      ],
    });
    expect(portfolio.sections[0].data.items).toHaveLength(1);
    expect(portfolio.sections[0].data.items[0].name).toBe("Ok");
    expect(JSON.stringify(portfolio.sections[0].data)).not.toContain("ok@example.test");
  });
});