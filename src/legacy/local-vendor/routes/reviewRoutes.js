const express = require("express");
const router = express.Router();
const {
  getAllReviews,
  createReview,
  updateReview,
  deleteReview,
} = require("../controllers/reviewController");
const { vendorWrite } = require("../../legacyWriteGuard");
const validateObjectIdParams = require("../../../shared/middleware/validateObjectIdParams");
const { legacyVendorReview } = require("../../../shared/middleware/legacyPublicSubmissions");

router.get("/:vendorId", validateObjectIdParams("vendorId"), getAllReviews);
router.post("/:vendorId", legacyVendorReview, createReview);
router.put("/:vendorId/:id", ...vendorWrite, updateReview);
router.delete("/:vendorId/:id", ...vendorWrite, deleteReview);

module.exports = router;
