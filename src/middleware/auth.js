/**
 * JWT authentication and role-based access control (RBAC) middleware.
 */

const jwt = require("jsonwebtoken");

function getJwtSecret() {
  return process.env.JWT_SECRET || "brewsync_dev_secret_jdcoem_2026_local_only";
}

function signUserToken(user) {
  return jwt.sign(
    {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
    },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || "12h" }
  );
}

function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Authentication required. Missing Bearer token." });
  }

  const token = authHeader.slice(7).trim();
  try {
    req.user = jwt.verify(token, getJwtSecret());
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired authentication token." });
  }
}

function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required." });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access denied. Role '${req.user.role}' cannot perform this action.`,
      });
    }
    return next();
  };
}

module.exports = { signUserToken, authenticate, authorize };
