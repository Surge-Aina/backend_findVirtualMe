const express = require("express");
const router = express.Router();
const multer = require("multer");
const storage = multer.memoryStorage();
const upload = multer({ storage });
const {
  uploadImage,
  addTag,
  updateTag,
  deleteTag,
  getTaggedImage,
  getAllTaggedImages,
  deleteTaggedImage,
} = require("../controllers/taggedImageController");
const { vendorWrite } = require("../../legacyWriteGuard");
const validateObjectIdParams = require("../../../shared/middleware/validateObjectIdParams");

// Upload a new image
router.post("/:vendorId/upload", ...vendorWrite, upload.single("image"), uploadImage);

// Add a tag to the image
router.post("/:vendorId/:imageId/tags", ...vendorWrite, addTag);

// Update a specific tag by image ID and tag index
router.put("/:vendorId/:imageId/tags/:tagIndex", ...vendorWrite, updateTag);

// Delete a specific tag by image ID and tag index
router.delete("/:vendorId/:imageId/tags/:tagIndex", ...vendorWrite, deleteTag);

// Get a single tagged image with populated tags
router.get("/:vendorId/:imageId", validateObjectIdParams("vendorId", "imageId"), getTaggedImage);

// Get all tagged images
router.get("/:vendorId", validateObjectIdParams("vendorId"), getAllTaggedImages);

router.delete("/:vendorId/:imageId", ...vendorWrite, deleteTaggedImage);

module.exports = router;
