import express from "express";
import { ObjectId } from "mongodb";
import multer from "multer";
import Stripe from "stripe";
import { col, getDB } from "./db.js";
import { requireAuth, optionalAuth, requireRole, issueToken } from "./middleware.js";

const r = express.Router();
const oid = (s) => { try { return new ObjectId(s); } catch { return null; } };
const pub = (u) => u && ({ id: String(u._id), name: u.name, email: u.email, image: u.image, role: u.role, businessName: u.businessName, subscriptionPlan: u.subscriptionPlan, isBlocked: !!u.isBlocked });
async function vendorOf(item) { const id = oid(item.vendorId); return id ? pub(await col("user").findOne({ _id: id })) : null; }
async function enrich(item) { return { ...item, id: String(item._id), vendor: await vendorOf(item), reviews: item.reviews || [] }; }
const CATEGORIES = ["Classic Pizzas", "Vegetarian Pizzas", "Meat Lovers", "Specialty / Gourmet Pizzas", "Sides & Appetizers", "Beverages & Desserts"];
export { CATEGORIES };

r.get("/health", (_req, res) => res.json({ ok: true, service: "pizzahub-server", time: new Date().toISOString() }));

// ---------- JWT ----------
r.get("/auth-token", requireAuth, (req, res) => res.json({ token: issueToken(req.user) }));

// ---------- Menu items ----------
r.get("/menu-items", async (req, res) => {
  const { search = "", category = "", location = "", sort = "", vendorId = "" } = req.query;
  const q = { status: "approved" };
  if (category && category !== "All") q.category = category;
  if (vendorId) q.vendorId = String(vendorId);
  if (search) q.itemName = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
  if (location) q.location = { $regex: location, $options: "i" };
  const sortOpt = sort === "price-asc" ? { price: 1 } : sort === "price-desc" ? { price: -1 } : { createdAt: -1 };
  const items = await col("menuItems").find(q).sort(sortOpt).limit(100).toArray();
  const enriched = await Promise.all(items.map(enrich));
  if (!sort) enriched.sort((a, b) => Number(b.vendor?.subscriptionPlan === "premium") - Number(a.vendor?.subscriptionPlan === "premium"));
  res.json(enriched);
});

r.get("/menu-items/mine", requireAuth, requireRole("vendor"), async (req, res) => {
  const items = await col("menuItems").find({ vendorId: req.user.id }).sort({ createdAt: -1 }).toArray();
  res.json(await Promise.all(items.map(enrich)));
});

export const isPremium = (u) => u?.subscriptionPlan === "premium" && (!u.subscriptionExpiresAt || new Date(u.subscriptionExpiresAt) > new Date());
async function activeCount(vendorId) {
  return col("menuItems").countDocuments({ vendorId, status: { $in: ["approved", "inactive"] } });
}
function validateItem(b) {
  if (!b.itemName?.trim()) return "Item name is required";
  if (!CATEGORIES.includes(b.category)) return "Please choose a valid category";
  if (!b.description?.trim()) return "Description is required";
  if (!(Number(b.price) > 0)) return "Price must be greater than 0";
  if (!b.location?.trim()) return "Location is required";
  if (!b.images?.length) return "At least one item image is required";
  return null;
}
r.post("/menu-items", requireAuth, requireRole("vendor"), async (req, res) => {
  const err = validateItem(req.body); if (err) return res.status(400).json({ message: err });
  const me = await col("user").findOne({ _id: oid(req.user.id) });
  if (!isPremium(me) && (await activeCount(req.user.id)) >= 3)
    return res.status(403).json({ message: "Free plan allows max 3 active items. Upgrade to Premium for unlimited items.", code: "FREE_PLAN_LIMIT" });
  const doc = {
    vendorId: req.user.id, itemName: req.body.itemName.trim(), category: req.body.category,
    description: req.body.description.trim(), price: Number(req.body.price), location: req.body.location.trim(),
    images: req.body.images.slice(0, 5), status: "pending", reviews: [], createdAt: new Date(),
  };
  const { insertedId } = await col("menuItems").insertOne(doc);
  res.status(201).json({ ...doc, id: String(insertedId), _id: insertedId });
});

r.get("/menu-items/:id", optionalAuth, async (req, res) => {
  const item = oid(req.params.id) && await col("menuItems").findOne({ _id: oid(req.params.id) });
  if (!item) return res.status(404).json({ message: "Menu item not found." });
  if (item.status !== "approved" && req.user?.role !== "admin" && item.vendorId !== req.user?.id) {
    return res.status(404).json({ message: "Menu item not found." });
  }
  res.json(await enrich(item));
});

r.patch("/menu-items/:id", requireAuth, async (req, res) => {
  const item = oid(req.params.id) && await col("menuItems").findOne({ _id: oid(req.params.id) });
  if (!item) return res.status(404).json({ message: "Menu item not found." });
  if (req.user.role !== "admin" && item.vendorId !== req.user.id) return res.status(403).json({ message: "You can only edit your own items." });
  const patch = {};
  if (req.user.role === "admin" && ["pending", "approved", "rejected", "inactive"].includes(req.body.status)) patch.status = req.body.status;
  if (req.user.role === "vendor") {
    if (req.body.itemName !== undefined || req.body.price !== undefined) {
      const merged = { ...item, ...req.body };
      const err = validateItem(merged); if (err) return res.status(400).json({ message: err });
    }
    ["itemName", "category", "description", "price", "location", "images"].forEach((k) => { if (req.body[k] !== undefined) patch[k] = k === "price" ? Number(req.body[k]) : req.body[k]; });
    if (req.body.status === "inactive" && item.status === "approved") patch.status = "inactive";
    else if (req.body.status === "approved" && item.status === "inactive") {
      const me = await col("user").findOne({ _id: oid(req.user.id) });
      if (!isPremium(me) && (await activeCount(req.user.id)) >= 3)
        return res.status(403).json({ message: "Free plan allows max 3 active items. Upgrade to Premium.", code: "FREE_PLAN_LIMIT" });
      patch.status = "approved";
    }
  }
  if (!Object.keys(patch).length) return res.status(400).json({ message: "Nothing to update." });
  await col("menuItems").updateOne({ _id: item._id }, { $set: patch });
  res.json({ message: "Menu item updated", ...patch });
});

r.delete("/menu-items/:id", requireAuth, async (req, res) => {
  const item = oid(req.params.id) && await col("menuItems").findOne({ _id: oid(req.params.id) });
  if (!item) return res.status(404).json({ message: "Menu item not found." });
  if (req.user.role !== "admin" && item.vendorId !== req.user.id) return res.status(403).json({ message: "Forbidden." });
  await col("menuItems").deleteOne({ _id: item._id });
  res.json({ message: "Menu item deleted" });
});

// Reviews (optional feature, embedded — no extra collection)
r.post("/menu-items/:id/reviews", requireAuth, async (req, res) => {
  const rating = Number(req.body.rating), text = String(req.body.text || "").trim();
  if (!(rating >= 1 && rating <= 5) || !text) return res.status(400).json({ message: "Rating (1–5) and a comment are required." });
  const item = oid(req.params.id) && await col("menuItems").findOne({ _id: oid(req.params.id) });
  if (!item || item.status !== "approved") return res.status(404).json({ message: "Menu item not found." });
  await col("menuItems").updateOne({ _id: item._id }, { $push: { reviews: { userId: req.user.id, userName: req.user.name, rating, text, createdAt: new Date() } } });
  res.status(201).json({ message: "Review added" });
});

// ---------- Orders ----------
async function enrichOrder(o) {
  const [item, customer, vendor] = await Promise.all([
    col("menuItems").findOne({ _id: oid(o.itemId) }), col("user").findOne({ _id: oid(o.customerId) }), col("user").findOne({ _id: oid(o.vendorId) }),
  ]);
  return { ...o, id: String(o._id), item: item && { id: String(item._id), itemName: item.itemName, images: item.images, price: item.price }, customer: pub(customer), vendor: pub(vendor) };
}
r.post("/orders", requireAuth, requireRole("customer"), async (req, res) => {
  const { itemId, deliveryDate, deliveryAddress, message = "" } = req.body;
  if (!deliveryDate || !deliveryAddress?.trim()) return res.status(400).json({ message: "Delivery date and address are required." });
  const item = oid(itemId) && await col("menuItems").findOne({ _id: oid(itemId) });
  if (!item || item.status !== "approved") return res.status(404).json({ message: "This item is not available to order." });
  if (item.vendorId === req.user.id) return res.status(400).json({ message: "You cannot order your own item." });
  const dup = await col("orders").findOne({ customerId: req.user.id, itemId: String(itemId), deliveryDate: String(deliveryDate), status: { $in: ["pending", "accepted"] } });
  if (dup) return res.status(409).json({ message: "You already have an active order for this item on that date." });
  const doc = { itemId: String(itemId), vendorId: item.vendorId, customerId: req.user.id, deliveryDate: String(deliveryDate), deliveryAddress: deliveryAddress.trim(), message: String(message), status: "pending", createdAt: new Date() };
  const { insertedId } = await col("orders").insertOne(doc);
  res.status(201).json({ ...doc, id: String(insertedId) });
});
r.get("/orders/mine", requireAuth, requireRole("customer"), async (req, res) => {
  const list = await col("orders").find({ customerId: req.user.id }).sort({ createdAt: -1 }).toArray();
  res.json(await Promise.all(list.map(enrichOrder)));
});
r.get("/orders/vendor", requireAuth, requireRole("vendor"), async (req, res) => {
  const list = await col("orders").find({ vendorId: req.user.id }).sort({ createdAt: -1 }).toArray();
  res.json(await Promise.all(list.map(enrichOrder)));
});
r.get("/orders/admin", requireAuth, requireRole("admin"), async (req, res) => {
  const list = await col("orders").find({}).sort({ createdAt: -1 }).limit(200).toArray();
  res.json(await Promise.all(list.map(enrichOrder)));
});
r.get("/orders/:id", requireAuth, async (req, res) => {
  const o = oid(req.params.id) && await col("orders").findOne({ _id: oid(req.params.id) });
  if (!o) return res.status(404).json({ message: "Order not found." });
  if (req.user.role !== "admin" && o.customerId !== req.user.id && o.vendorId !== req.user.id) return res.status(403).json({ message: "Forbidden." });
  res.json(await enrichOrder(o));
});
r.patch("/orders/:id/status", requireAuth, async (req, res) => {
  const next = String(req.body.status || "").toLowerCase();
  const o = oid(req.params.id) && await col("orders").findOne({ _id: oid(req.params.id) });
  if (!o) return res.status(404).json({ message: "Order not found." });
  if (o.status !== "pending") return res.status(400).json({ message: `Order is already ${o.status}; it cannot be changed.` });
  if ((next === "accepted" || next === "rejected") && (req.user.role !== "vendor" || o.vendorId !== req.user.id))
    return res.status(403).json({ message: "Only the item's vendor can accept or reject this order." });
  if (next === "cancelled" && (req.user.role !== "customer" || o.customerId !== req.user.id))
    return res.status(403).json({ message: "Only the customer can cancel, and only while pending." });
  if (!["accepted", "rejected", "cancelled"].includes(next)) return res.status(400).json({ message: "Invalid status." });
  await col("orders").updateOne({ _id: o._id }, { $set: { status: next } });
  res.json({ message: `Order ${next}`, status: next });
});

// ---------- Users / profile / favorites ----------
r.get("/profile/me", requireAuth, async (req, res) => {
  const u = await col("user").findOne({ _id: oid(req.user.id) });
  res.json(pub(u) || req.user);
});
r.patch("/profile/me", requireAuth, async (req, res) => {
  const patch = {};
  if (req.body.name?.trim()) patch.name = req.body.name.trim();
  if (req.body.businessName !== undefined) patch.businessName = String(req.body.businessName);
  if (req.body.image !== undefined) patch.image = String(req.body.image);
  // role / subscriptionPlan / isBlocked are never client-editable here
  if (!Object.keys(patch).length) return res.status(400).json({ message: "Nothing to update." });
  await col("user").updateOne({ _id: oid(req.user.id) }, { $set: patch });
  res.json({ message: "Profile updated", ...patch });
});
r.post("/profile/favorites", requireAuth, requireRole("customer"), async (req, res) => {
  const favs = Array.isArray(req.body.favorites) ? req.body.favorites.map(String).slice(0, 100) : [];
  await col("user").updateOne({ _id: oid(req.user.id) }, { $set: { favorites: favs } });
  res.json({ favorites: favs });
});
r.get("/users", requireAuth, requireRole("admin"), async (req, res) => {
  const { search = "", role = "" } = req.query;
  const q = {};
  if (role) q.role = role;
  if (search) q.$or = [{ name: { $regex: search, $options: "i" } }, { email: { $regex: search, $options: "i" } }];
  const users = await col("user").find(q).sort({ createdAt: -1 }).limit(200).toArray();
  res.json(users.map((u) => ({ ...pub(u), emailVerified: u.emailVerified, createdAt: u.createdAt })));
});
r.patch("/users/:id/block", requireAuth, requireRole("admin"), async (req, res) => {
  const target = oid(req.params.id) && await col("user").findOne({ _id: oid(req.params.id) });
  if (!target) return res.status(404).json({ message: "User not found." });
  if (String(target._id) === req.user.id) return res.status(400).json({ message: "You cannot block yourself." });
  await col("user").updateOne({ _id: target._id }, { $set: { isBlocked: !!req.body.isBlocked } });
  res.json({ message: req.body.isBlocked ? "User blocked" : "User unblocked" });
});
r.get("/users/admin/all-items", requireAuth, requireRole("admin"), async (req, res) => {
  const { search = "", status = "" } = req.query;
  const q = {};
  if (status) q.status = status;
  if (search) q.itemName = { $regex: search, $options: "i" };
  const items = await col("menuItems").find(q).sort({ createdAt: -1 }).limit(200).toArray();
  res.json(await Promise.all(items.map(enrich)));
});

// ---------- Stats ----------
r.get("/stats", requireAuth, async (req, res) => {
  const users = col("user"), items = col("menuItems"), orders = col("orders"), tx = col("transactions");
  if (req.user.role === "admin") {
    res.json({
      totalUsers: await users.countDocuments({}), totalVendors: await users.countDocuments({ role: "vendor" }),
      totalCustomers: await users.countDocuments({ role: "customer" }), totalItems: await items.countDocuments({}),
      pendingItems: await items.countDocuments({ status: "pending" }), totalOrders: await orders.countDocuments({}),
      totalTransactions: await tx.countDocuments({}), paidTransactions: await tx.countDocuments({ status: "paid" }),
    });
  } else if (req.user.role === "vendor") {
    const mineItems = await items.find({ vendorId: req.user.id }).toArray();
    res.json({
      totalItems: mineItems.length, activeItems: mineItems.filter((i) => i.status === "approved").length,
      pendingItems: mineItems.filter((i) => i.status === "pending").length,
      pendingOrders: await orders.countDocuments({ vendorId: req.user.id, status: "pending" }),
      acceptedOrders: await orders.countDocuments({ vendorId: req.user.id, status: "accepted" }),
      subscriptionPlan: req.user.subscriptionPlan || "free",
    });
  } else {
    const mine = await orders.find({ customerId: req.user.id }).toArray();
    res.json({ total: mine.length, pending: mine.filter((o) => o.status === "pending").length, accepted: mine.filter((o) => o.status === "accepted").length, rejected: mine.filter((o) => o.status === "rejected").length, cancelled: mine.filter((o) => o.status === "cancelled").length });
  }
});

// ---------- Transactions ----------
r.get("/transactions", requireAuth, async (req, res) => {
  const q = req.user.role === "admin" ? {} : { vendorId: req.user.id };
  if (req.user.role === "customer") return res.status(403).json({ message: "Forbidden." });
  const list = await col("transactions").find(q).sort({ createdAt: -1 }).limit(200).toArray();
  const out = [];
  for (const t of list) { const v = await col("user").findOne({ _id: oid(t.vendorId) }); out.push({ ...t, id: String(t._id), vendor: pub(v) }); }
  res.json(out);
});

// ---------- Stripe ----------
const stripe = () => process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
async function activatePremium(tx, subscriptionId) {
  if (!tx || (tx.status === "paid" && tx.activatedAt)) return;
  const subId = subscriptionId || tx.stripeSubscriptionId || null;
  await col("transactions").updateOne(
    { _id: tx._id },
    { $set: { status: "paid", activatedAt: new Date(), ...(subId ? { stripeSubscriptionId: subId } : {}) } }
  );
  const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  await col("user").updateOne({ _id: oid(tx.vendorId) }, { $set: { subscriptionPlan: "premium", subscriptionExpiresAt: expires } });
}
r.post("/payments/create-checkout", requireAuth, requireRole("vendor"), async (req, res) => {
  const s = stripe();
  if (!s) return res.status(503).json({ message: "Stripe is not configured on the server (STRIPE_SECRET_KEY missing)." });
  const priceId = process.env.STRIPE_PRICE_ID;
  const hasRealPrice = Boolean(priceId && !priceId.includes("..."));
  const base = (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();
  const session = await s.checkout.sessions.create({
    mode: "subscription",
    line_items: hasRealPrice ? [{ price: priceId, quantity: 1 }] : [{
      price_data: { currency: "usd", product_data: { name: "PizzaHub Premium (Vendor)", description: "Unlimited menu items, premium badge & featured placement" }, unit_amount: 2900, recurring: { interval: "month" } }, quantity: 1,
    }],
    success_url: `${base}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/payment/cancel`,
    metadata: { vendorId: req.user.id, plan: "premium" },
    client_reference_id: req.user.id,
  });
  await col("transactions").insertOne({
    vendorId: req.user.id, plan: "premium", amount: 29, currency: "usd",
    stripeSessionId: session.id, stripeSubscriptionId: session.subscription || null,
    status: "pending", createdAt: new Date(),
  });
  res.json({ url: session.url, sessionId: session.id });
});
// Server-side verification fallback (primary path is the webhook). Never trusts the redirect alone.
r.post("/payments/verify-session", requireAuth, requireRole("vendor"), async (req, res) => {
  const s = stripe(); if (!s) return res.status(503).json({ message: "Stripe is not configured." });
  const { sessionId } = req.body;
  const tx = await col("transactions").findOne({ stripeSessionId: sessionId, vendorId: req.user.id });
  if (!tx) return res.status(404).json({ message: "Transaction not found." });
  const session = await s.checkout.sessions.retrieve(sessionId);
  if (session.payment_status === "paid" || session.status === "complete") { await activatePremium(tx, session.subscription); return res.json({ message: "Premium activated", status: "paid" }); }
  res.json({ message: "Payment not completed yet", status: tx.status });
});

// ---------- ImgBB upload ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
r.post("/upload", requireAuth, requireRole("vendor"), upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: "No image file provided." });
  const b64 = req.file.buffer.toString("base64");
  if (process.env.IMGBB_API_KEY) {
    const form = new FormData(); form.append("image", b64);
    const up = await fetch(`https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`, { method: "POST", body: form });
    const json = await up.json();
    if (!up.ok || !json.success) return res.status(502).json({ message: "ImgBB upload failed: " + (json?.error?.message || up.status) });
    return res.json({ url: json.data.url, display_url: json.data.display_url });
  }
  // Dev fallback so the flow works before an ImgBB key is configured.
  res.json({ url: `data:${req.file.mimetype};base64,${b64}`, fallback: true });
});

export async function handleStripeWebhook(req, res) {
  const s = stripe();
  if (!s) return res.status(503).send("Stripe not configured");
  let event;
  try { event = s.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET); }
  catch (e) { return res.status(400).send(`Webhook Error: ${e.message}`); }
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const tx = await col("transactions").findOne({ stripeSessionId: session.id });
    if (tx) await activatePremium(tx, session.subscription);
  }
  if (event.type === "customer.subscription.deleted") {
    const subId = event.data.object.id;
    const tx = await col("transactions").findOne({ stripeSubscriptionId: subId });
    if (tx) await col("user").updateOne({ _id: oid(tx.vendorId) }, { $set: { subscriptionPlan: "free", subscriptionExpiresAt: null } });
  }
  res.json({ received: true });
}
export default r;

