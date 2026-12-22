const { isValidObjectIdParam } = require("../validation/objectIdParam");

/**
 * Rejects malformed Mongo ObjectId route params before Mongoose queries (prevents 500/CastError leaks).
 */
function validateObjectIdParams(...paramNames) {
  const names = paramNames.length ? paramNames : ["id"];
  return (req, res, next) => {
    for (const name of names) {
      const value = req.params[name];
      if (value === undefined) continue;
      if (!isValidObjectIdParam(value)) {
        return res.status(400).json({ error: "Invalid identifier" });
      }
    }
    return next();
  };
}

module.exports = validateObjectIdParams;