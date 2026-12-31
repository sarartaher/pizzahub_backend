import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { col } from "./db.js";

let authRef;
export const setAuth = (a) => (authRef = a);

async function userFromSession(req) {
  // Verify the Better Auth session cookie directly against the session collection.
  // (auth.api.getSession proved brittle with Express request headers across BA versions.)
  try {
    const raw = req.headers.cookie || "";
    const m = raw.match(/(?:__Secure-)?better-auth\.session_token=([^;]+)/);
    if (!m) return null;
    const token = decodeURIComponent(m[1]).split(".")[0];
    const session = await col("session").findOne({ token });
    if (!session || new Date(session.expiresAt) < new Date()) return null;
    const user = await col("user").findOne({ _id: session.userId });
    return user || await col("user").findOne({ _id: String(session.userId) });
  } catch (e) { console.error("session lookup error:", String(e?.message || e).slice(0, 200)); return null; }
}
function userFromJwt(req) {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Bearer ")) return null;
  try { return jwt.verify(h.slice(7), process.env.JWT_SECRET || process.env.BETTER_AUTH_SECRET || "dev-only-change-me-secret-please"); }
  catch { return null; }
}

async function resolveUser(req) {
  const tokenUser = userFromJwt(req);
  let user = null;
  if (tokenUser?.id) {
    user = await col("user").findOne({ _id: tokenUser.id })
      || (ObjectId && ObjectId.isValid(tokenUser.id) ? await col("user").findOne({ _id: new ObjectId(tokenUser.id) }) : null);
  }
  if (!user) {
    const su = await userFromSession(req);
    if (su) user = await col("user").findOne({ _id: su._id || su.id }) || su;
  }
  return user;
}

// Attaches req.user when a valid credential is present, without failing anonymous requests.
export async function optionalAuth(req, _res, next) {
  const user = await resolveUser(req);
  if (user && !user.isBlocked) req.user = { ...user, id: String(user._id || user.id) };
  next();
}

// Verifies Better Auth session cookie OR Bearer JWT (issued by GET /api/auth-token).
export async function requireAuth(req, res, next) {
  const user = await resolveUser(req);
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
