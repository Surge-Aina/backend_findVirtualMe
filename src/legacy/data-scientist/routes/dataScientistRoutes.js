const express = require('express');
const router = express.Router();
const {
  getPortfolio,
  addPortfolioItem,
  updatePortfolioItem,
  deletePortfolioItem,
  updatePortfolio,
  getTestimonials,
  submitTestimonial
} = require('../controllers/dataScientistController');
const { submitContact } = require('../controllers/dataScientistContactController');
const { dataScientistWrite } = require('../../legacyWriteGuard');
const {
  legacyDataScientistContact,
  legacyDataScientistTestimonial,
} = require('../../../shared/middleware/legacyPublicSubmissions');


// Main portfolio routes
router.get('/', getPortfolio);
router.post('/contact', legacyDataScientistContact, submitContact);

// Visitor submissions. Registered before /:section so they stay public.
router.get('/testimonials', getTestimonials);
router.post('/testimonials', legacyDataScientistTestimonial, submitTestimonial);

// Update entire portfolio (must be last to avoid conflicts)
router.patch('/update', ...dataScientistWrite, updatePortfolio);

// Section-specific routes
router.post('/:section', ...dataScientistWrite, addPortfolioItem);
router.patch('/:section/:id', ...dataScientistWrite, updatePortfolioItem);
router.delete('/:section/:id', ...dataScientistWrite, deletePortfolioItem);

module.exports = router;
