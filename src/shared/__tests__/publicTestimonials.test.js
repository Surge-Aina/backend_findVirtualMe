const mongoose = require("mongoose");
const {
  isPublicTestimonialApproved,
  publicTestimonialsFromList,
  redactPublicPortfolioDocument,
  scrubPublicTestimonialEntry,
  mergeTestimonialsPreservingNonPublic,
} = require("../publicTestimonials");

const Testimonial = require("../../legacy/data-scientist/models/testimonialModel");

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

  it("preserves _id and createdAt on public testimonial entries", () => {
    const createdAt = new Date("2024-06-01T10:00:00.000Z");
    const out = scrubPublicTestimonialEntry({
      _id: "507f1f77bcf86cd799439011",
      name: "Pat",
      review: "Great",
      createdAt,
      email: "pat@example.test",
    });
    expect(out._id).toBe("507f1f77bcf86cd799439011");
    expect(out.createdAt).toBe(createdAt);
    expect(out.email).toBeUndefined();
  });

  it("preserves mongoose ObjectId and Date on lean and document rows", () => {
    const id = new mongoose.Types.ObjectId("507f1f77bcf86cd799439099");
    const createdAt = new Date("2024-01-15T12:00:00.000Z");
    const leanRow = {
      _id: id,
      name: "Lean",
      review: "Good",
      rating: 5,
      isApproved: true,
      createdAt,
      email: "lean@example.test",
    };
    const leanOut = scrubPublicTestimonialEntry(leanRow);
    expect(leanOut._id).toBe(id.toHexString());
    expect(leanOut.createdAt).toEqual(createdAt);
    expect(JSON.parse(JSON.stringify(leanOut))).toEqual({
      _id: id.toHexString(),
      name: "Lean",
      review: "Good",
      rating: 5,
      createdAt: createdAt.toISOString(),
    });

    const doc = new Testimonial({
      _id: id,
      name: "Doc",
      email: "doc@example.test",
      rating: 4,
      review: "Fine",
      isApproved: true,
      createdAt,
    });
    const fromDoc = publicTestimonialsFromList([doc]);
    expect(fromDoc).toHaveLength(1);
    expect(fromDoc[0]._id).toBe(id.toHexString());
    expect(fromDoc[0].createdAt).toEqual(createdAt);
    expect(JSON.parse(JSON.stringify(fromDoc[0]))._id).toBe(id.toHexString());
  });

  it("mergeTestimonialsPreservingNonPublic keeps hidden rows and emails after public load", () => {
    const existing = [
      { name: "Live", quote: "Yes", email: "live@example.test" },
      { name: "Hidden", quote: "No", email: "hidden@example.test", approved: false },
    ];
    const fromPublic = [{ name: "Live", quote: "Yes" }];
    const merged = mergeTestimonialsPreservingNonPublic(existing, fromPublic);
    expect(merged).toHaveLength(2);
    expect(merged.find((t) => t.name === "Hidden").email).toBe("hidden@example.test");
    expect(merged.find((t) => t.name === "Live").email).toBe("live@example.test");
  });

  it("drops nested contact fields and unknown internal keys", () => {
    const out = scrubPublicTestimonialEntry({
      name: "Alex",
      role: "CEO",
      company: "Acme",
      quote: "Solid work",
      rating: 5,
      email: "alex@example.test",
      internalReviewerId: "rev_secret_1",
      author: { name: "Nested", email: "nested@example.test" },
      meta: { contactEmail: "meta@example.test", note: "private" },
    });
    expect(out).toEqual({
      name: "Alex",
      role: "CEO",
      company: "Acme",
      quote: "Solid work",
      rating: 5,
    });
    expect(JSON.stringify(out)).not.toContain("@example.test");
    expect(JSON.stringify(out)).not.toContain("rev_secret");
  });

  it("publicTestimonialsFromList deep-scrubs each approved row", () => {
    const rows = publicTestimonialsFromList([
      {
        name: "Sam",
        review: "Thanks",
        isApproved: true,
        subscriberEmail: "sam@example.test",
        _moderation: { email: "mod@example.test" },
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ name: "Sam", review: "Thanks" });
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