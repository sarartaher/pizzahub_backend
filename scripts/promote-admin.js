// Promote an existing user to admin: node scripts/promote-admin.js admin@example.com
import "dotenv/config";
import { MongoClient } from "mongodb";
const email = (process.argv[2] || process.env.ADMIN_EMAIL || "").toLowerCase();
if (!email || !process.env.MONGODB_URI) { console.error("Usage: MONGODB_URI=... node scripts/promote-admin.js <email>"); process.exit(1); }
const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(process.env.DB_NAME || "pizzahub");
const res = await db.collection("user").updateOne({ email }, { $set: { role: "admin", isBlocked: false } });
console.log(res.matchedCount ? `Promoted ${email} to admin` : `No user found for ${email} — sign up first via the app`);
await client.close();
