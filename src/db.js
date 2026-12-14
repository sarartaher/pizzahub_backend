import { MongoClient } from "mongodb";

let client, db;
export async function connectDB() {
  if (db) return db;
  let uri = process.env.MONGODB_URI;
  if (!uri) {
    if (process.env.NODE_ENV === "production") throw new Error("MONGODB_URI is required in production");
    const { MongoMemoryServer } = await import("mongodb-memory-server");
    const mongod = await MongoMemoryServer.create();
    uri = mongod.getUri();
    console.log("No MONGODB_URI set — using in-memory MongoDB (dev only):", uri);
  }
  client = new MongoClient(uri);
  await client.connect();
  db = client.db(process.env.DB_NAME || "pizzahub");
  await db.collection("menuItems").createIndex({ status: 1, category: 1 });
  await db.collection("orders").createIndex({ customerId: 1, status: 1 });
  await db.collection("transactions").createIndex({ vendorId: 1, createdAt: -1 });
  return db;
}
export const getDB = () => db;
export const col = (name) => db.collection(name);
