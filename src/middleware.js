import jwt from "jsonwebtoken";
import { fromNodeHeaders } from "better-auth/node";
import { col } from "./db.js";

let authRef;
export const setAuth = (a) => (authRef = a);

async function userFromSession(req) {
  try {
    const s = await authRef.api.getSession({ headers: fromNodeHeaders(req) });
    return s?.user || null;
  } catch { return null; }
}
function userFromJwt(req) {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Bearer ")) return null;
  try { return jwt.verify(h.slice(7), process.env.JWT_SECRET || process.env.BETTER_AUTH_SECRET || "dev-only-change-me-secret-please"); }
  catch { return null; }
}

// Verifies Better Auth session cookie OR Bearer JWT (issued by GET /api/auth-token).
export async function requireAuth(req, res, next) {
  const tokenUser = userFromJwt(req);
  let user = tokenUser?.id ? await col("user").findOne({ _id: tokenUser.id }) : null;
  if (!user) {
    const su = await userFromSession(req);
    if (su) user = await col("user").findOne({ _id: su._id || su.id }) || su;
  }
  if (!user) return res.status(401).json({ message: "Unauthorized. Please sign in." });
  if (user.isBlocked) return res.status(403).json({ message: "Your account has been blocked." });
  req.user = { ...user, id: String(user._id || user.id) };
  next();
}
export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ message: "Forbidden for your role." });

export const issueToken = (user) =>
  jwt.sign({ id: String(user._id || user.id), email: user.email, role: user.role },
    process.env.JWT_SECRET || process.env.BETTER_AUTH_SECRET || "dev-only-change-me-secret-please",
    { expiresIn: "7d" });
