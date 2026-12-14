// Smoke test against a running server:  BASE=http://localhost:5000 node scripts/smoke-test.js
const B = process.env.BASE || "http://localhost:5000";
const jar = async (path, opts = {}, j = {}) => {
  const res = await fetch(B + path, { ...opts, headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", cookie: j.c || "", ...(opts.headers || {}) } });
  if (res.headers.getSetCookie) { const a = res.headers.getSetCookie(); if (a.length) j.c = a.map((s) => s.split(";")[0]).join("; "); }
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
let fails = 0;
const check = (name, ok) => { console.log(ok ? "PASS" : "FAIL", name); if (!ok) fails++; };

const health = await jar("/api/health"); check("health", health.status === 200 && health.body.ok);
const vendor = {}, customer = {};
const ts = Date.now();
let r = await jar("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ name: "Smoke Vendor", email: `v${ts}@test.app`, password: "Vendor@1", role: "vendor", businessName: "Smoke Trattoria" }) }, vendor);
check("vendor sign-up", r.status === 200);
r = await jar("/api/profile/me", {}, vendor); check("vendor profile role", r.status === 200 && r.body.role === "vendor");
r = await jar("/api/auth-token", {}, vendor); check("JWT issued", r.status === 200 && !!r.body.token);
const jwtStats = await fetch(B + "/api/stats", { headers: { Authorization: `Bearer ${r.body.token}` } });
check("JWT-only access to protected route", jwtStats.status === 200);
const bad = await fetch(B + "/api/stats", { headers: { Authorization: "Bearer bad.token.here" } });
check("invalid JWT rejected (401)", bad.status === 401);
r = await jar("/api/menu-items", { method: "POST", body: JSON.stringify({ itemName: "Smoke Pizza", category: "Classic Pizzas", description: "Test", price: 9.99, location: "Downtown", images: ["https://example.com/p.jpg"] }) }, vendor);
check("vendor creates item as pending", r.status === 201 && r.body.status === "pending");
const itemId = r.body.id;
r = await jar("/api/menu-items?search=Smoke", {}, {}); check("pending item hidden publicly", r.status === 200 && r.body.length === 0);
r = await jar("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ name: "Smoke Customer", email: `c${ts}@test.app`, password: "Customer@1", role: "customer" }) }, customer);
check("customer sign-up", r.status === 200);
r = await jar("/api/orders", { method: "POST", body: JSON.stringify({ itemId, deliveryDate: "2026-12-20", deliveryAddress: "1 Test St" }) }, customer);
check("cannot order pending item (404)", r.status === 404);
r = await jar("/api/users", {}, vendor); check("vendor blocked from admin API (403)", r.status === 403);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
