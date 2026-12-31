import "dotenv/config";
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { connectDB } from "./db.js";
import { createAuth } from "./auth.js";
import { setAuth } from "./middleware.js";
import routes, { handleStripeWebhook } from "./routes.js";

const app = express();
app.use(cors({
  origin: [...new Set([
    ...(process.env.CLIENT_URL || "http://localhost:3000").split(",").map((s) => s.trim()).filter(Boolean),
    ...(process.env.NODE_ENV !== "production" ? ["http://localhost:3000"] : []),
    "https://pizzahub-two-nu.vercel.app",
  ])],
  credentials: true,
}));

await connectDB();
const auth = createAuth();
setAuth(auth);

// Stripe webhook needs the raw body — register BEFORE express.json()
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);
app.use(express.json({ limit: "10mb" }));

app.all("/api/auth/*", (req, res) => toNodeHandler(auth)(req, res));
app.use("/api", routes);
const primaryClient = (process.env.CLIENT_URL || "https://pizzahub-two-nu.vercel.app").split(",")[0].trim().replace(/\/$/, "");
app.get(/^\/(?!api(\/|$)).*/, (req, res) => res.redirect(302, `${primaryClient}${req.originalUrl}`));
app.use((_req, res) => res.status(404).json({ message: "API route not found" }));
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ message: "Server error" }); });

if (!process.env.VERCEL) {
  const port = process.env.PORT || 5000;
  app.listen(port, () => console.log(`PizzaHub server on http://localhost:${port}`));
}
export default app;
