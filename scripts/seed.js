// Seeds: admin (ADMIN_EMAIL/ADMIN_PASSWORD), a demo vendor + approved menu items.
// Usage: npm run seed   (server keeps an in-memory DB only in dev without MONGODB_URI — then run dev server first? No: seed connects to same URI env.)
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";

const uri = process.env.MONGODB_URI;
if (!uri) { console.error("Set MONGODB_URI before seeding (in-memory DB cannot be shared across processes)."); process.exit(1); }
const client = new MongoClient(uri);
await client.connect();
const db = client.db(process.env.DB_NAME || "pizzahub");

// Admin must be created through Better Auth so the password hash is valid.
// This script inserts the user row only if you also register that email via /sign-up first and then promote it.
const adminEmail = (process.env.ADMIN_EMAIL || "admin@pizzahub.app").toLowerCase();
const admin = await db.collection("user").findOne({ email: adminEmail });
if (admin) await db.collection("user").updateOne({ _id: admin._id }, { $set: { role: "admin" } });
else console.log(`No user ${adminEmail} yet — sign up with that email first, then re-run seed to promote to admin.`);

let vendor = await db.collection("user").findOne({ email: "vendor@pizzahub.app" });
if (!vendor) {
  const id = new ObjectId();
  await db.collection("user").insertOne({ _id: id, name: "Demo Trattoria", email: "vendor@pizzahub.app", emailVerified: true, businessName: "Demo Trattoria", role: "vendor", subscriptionPlan: "premium", isBlocked: false, createdAt: new Date(), updatedAt: new Date() });
  vendor = { _id: id };
  console.log("Demo vendor inserted (sign up as vendor@pizzahub.app via the app to get a login for it, or update its account row).");
}
const samples = [
  ["Wood-Fired Margherita", "Classic Pizzas", "San Marzano tomato, fior di latte, basil, cold-pressed olive oil on a 48-hour dough.", 12.99, "Downtown"],
  ["Garden Verde", "Vegetarian Pizzas", "Grilled zucchini, pesto swirl, cherry tomatoes, red onion, mozzarella.", 14.49, "Riverside"],
  ["Smoked Pepperoni Beast", "Meat Lovers", "Double pepperoni, smoked scamorza, chili honey drizzle.", 17.99, "Downtown"],
  ["Truffle Funghi", "Specialty / Gourmet Pizzas", "Wild mushrooms, truffle cream, thyme, aged parmesan.", 19.99, "Old Town"],
  ["Garlic Parmesan Knots", "Sides & Appetizers", "Six warm sourdough knots brushed with roasted garlic herb butter and marinara.", 7.99, "Midtown"],
  ["Classic Tiramisu & Soda", "Beverages & Desserts", "Espresso-soaked mascarpone tiramisu paired with chilled craft blood-orange soda.", 9.49, "Riverside"],
];
const imgs = [
  "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1593560708920-61dd98c46a4e?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1571407970349-bc81e7e96d47?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1571115177098-24ec42ed204d?auto=format&fit=crop&w=900&q=80",
];
for (let i = 0; i < samples.length; i++) {
  const [itemName, category, description, price, location] = samples[i];
  const exists = await db.collection("menuItems").findOne({ itemName });
  if (exists) continue;
  await db.collection("menuItems").insertOne({ vendorId: String(vendor._id), itemName, category, description, price, location, images: [imgs[i]], status: "approved", reviews: [], createdAt: new Date() });
}
console.log("Seed done.");
await client.close();
