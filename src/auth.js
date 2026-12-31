import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { getDB } from "./db.js";

export function createAuth() {
  const db = getDB();
  const social = {};
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    social.google = { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET };
  }
  return betterAuth({
    appName: "PizzaHub",
    secret: process.env.BETTER_AUTH_SECRET || process.env.JWT_SECRET || "dev-only-change-me-secret-please",
    baseURL: process.env.BETTER_AUTH_URL || "http://localhost:5000",
    trustedOrigins: [...new Set([
      ...(process.env.CLIENT_URL || "http://localhost:3000").split(",").map((s) => s.trim()).filter(Boolean),
      ...(process.env.NODE_ENV !== "production" ? ["http://localhost:3000"] : []),
      "https://pizzahub-two-nu.vercel.app",
    ])],
    advanced: process.env.NODE_ENV === "production" || process.env.VERCEL
      ? { defaultCookieAttributes: { sameSite: "none", secure: true } }
      : undefined,
    database: mongodbAdapter(db),
    emailAndPassword: { enabled: true, minPasswordLength: 6, maxPasswordLength: 128 },
    socialProviders: social,
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "customer", input: true },
        isBlocked: { type: "boolean", required: false, defaultValue: false, input: false },
        businessName: { type: "string", required: false, input: true },
        subscriptionPlan: { type: "string", required: false, defaultValue: "free", input: false },
        subscriptionExpiresAt: { type: "date", required: false, input: false },
        favorites: { type: "string[]", required: false, defaultValue: [], input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // Admin can never be self-registered; public sign-up is vendor/customer only.
            const role = user.role === "vendor" ? "vendor" : "customer";
            return { data: { ...user, role, isBlocked: false, subscriptionPlan: "free" } };
          },
        },
      },
    },
  });
}
