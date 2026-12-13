/**
 * BrewSync AI — Comprehensive End-to-End Automated Test Suite (22 Test Cases).
 *
 * Runs against an isolated MongoDB test database (brewsync_activity_test),
 * real Express + Socket.IO server, real JWT RBAC, RAG, OpenClaw, MCP, and
 * a real local HTTP webhook receiver for n8n signature verification.
 */

require("dotenv").config();
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { io: ioClient } = require("socket.io-client");

const { connectDatabase } = require("../src/config/db");
const { ensureSeedData } = require("../src/seed/seedData");
const { createHttpAndSocketServer } = require("../src/server");
const { handleRpcRequest } = require("../src/mcp/mcpServer");
const { triggerN8nWorkflow, signPayload } = require("../src/services/n8nService");

const MenuItem = require("../src/models/MenuItem");
const Order = require("../src/models/Order");
const Inventory = require("../src/models/Inventory");
const Payment = require("../src/models/Payment");
const { DailyAdjustment, DailyClosing } = require("../src/models/DailyLedger");

let httpServer;
let baseUrl;
let staffToken;
let adminToken;
let kitchenToken;
let customerToken;

async function api(method, path, body = null, token = "") {
  const headers = {};
  if (body !== null) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json();
  return { status: resp.status, data };
}

test.before(async () => {
  const testUri = "mongodb://127.0.0.1:27017/brewsync_activity_test";
  await connectDatabase(testUri);
  await mongoose.connection.db.dropDatabase();
  await ensureSeedData();

  const srv = createHttpAndSocketServer();
  httpServer = srv.httpServer;
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address();
  baseUrl = `http://127.0.0.1:${port}`;

  const login = async (email, password) => {
    const res = await api("POST", "/api/auth/login", { email, password });
    return res.data.token;
  };
  staffToken = await login("staff@brewsync.local", "staff123");
  adminToken = await login("admin@brewsync.local", "admin123");
  kitchenToken = await login("kitchen@brewsync.local", "kitchen123");
  customerToken = await login("customer@brewsync.local", "customer123");
});

test.after(async () => {
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  }
});

test("01. Menu loading returns all 6 seeded drinks with correct prices", async () => {
  const { status, data } = await api("GET", "/api/menu");
  assert.equal(status, 200);
  assert.equal(data.items.length, 6);
  assert.equal(data.items[0].name, "Cranberry Cold Brew");
  assert.equal(data.items[0].price, 169);
});

test("02. Single menu item lookup works and returns 404 for unknown item", async () => {
  const ok = await api("GET", "/api/menu/2");
  const miss = await api("GET", "/api/menu/999");
  assert.equal(ok.status, 200);
  assert.equal(ok.data.item.name, "Hazelnut Latte");
  assert.equal(miss.status, 404);
});

test("03. Product search filters menu items by name or tasting note", async () => {
  const { status, data } = await api("GET", "/api/menu?q=cold%20brew");
  assert.equal(status, 200);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].slug, "cranberry-cold-brew");
});

test("04. Order creation rejects empty cart or missing customer name", async () => {
  const { status, data } = await api("POST", "/api/orders", { customer_name: "", items: [] });
  assert.equal(status, 400);
  assert.ok(data.error);
});

test("05. Order creation calculates total on backend and ignores untrusted client price", async () => {
  const { status, data } = await api("POST", "/api/orders", {
    customer_name: "Aarav",
    service_type: "Table 1",
    special_instructions: "Less ice",
    payment_method: "UPI",
    client_request_id: "req-unique-005",
    items: [{ id: 1, qty: 2, price: 1 }], // Untrusted price=1 must be ignored
  });
  assert.equal(status, 201);
  assert.equal(data.order.total_amount, 338); // 2 * 169
  assert.equal(data.order.status, "PLACED");
  assert.match(data.order.token, /^BS-\d+$/);

  const payDoc = await Payment.findOne({ token: data.order.token });
  assert.equal(payDoc.amount, 338);
});

test("06. Duplicate order prevention rejects identical client_request_id with 409", async () => {
  const { status, data } = await api("POST", "/api/orders", {
    customer_name: "Aarav",
    client_request_id: "req-unique-005",
    items: [{ id: 1, qty: 2 }],
  });
  assert.equal(status, 409);
  assert.match(data.error, /Duplicate order prevented/);
});

test("07. Staff authentication rejects wrong password with 401", async () => {
  const { status } = await api("POST", "/api/auth/login", {
    email: "staff@brewsync.local",
    password: "wrong_password",
  });
  assert.equal(status, 401);
});

test("08. RBAC blocks unauthenticated and unauthorized roles (401 / 403)", async () => {
  const noAuth = await api("GET", "/api/orders");
  const custOrders = await api("GET", "/api/orders", null, customerToken);
  const custAnalytics = await api("GET", "/api/analytics/sales", null, customerToken);
  assert.equal(noAuth.status, 401);
  assert.equal(custOrders.status, 403);
  assert.equal(custAnalytics.status, 403);
});

test("09. Complete order lifecycle transitions: PLACED -> CONFIRMED -> SENT_TO_KITCHEN -> ACCEPTED -> PREPARING -> READY -> COMPLETED", async () => {
  const created = await api("POST", "/api/orders", {
    customer_name: "Riya",
    client_request_id: "req-lifecycle-009",
    items: [{ id: 3, qty: 1 }], // Iced Latte 139
  });
  const token = created.data.order.token;

  const s1 = await api("PATCH", `/api/orders/${token}/status`, { status: "CONFIRMED" }, staffToken);
  const s2 = await api("PATCH", `/api/orders/${token}/status`, { status: "SENT_TO_KITCHEN" }, staffToken);
  const s3 = await api("PATCH", `/api/orders/${token}/status`, { status: "ACCEPTED" }, kitchenToken);
  const s4 = await api("PATCH", `/api/orders/${token}/status`, { status: "PREPARING" }, kitchenToken);
  const s5 = await api("PATCH", `/api/orders/${token}/status`, { status: "READY" }, kitchenToken);
  const s6 = await api("PATCH", `/api/orders/${token}/status`, { status: "COMPLETED" }, staffToken);

  assert.equal(s1.data.order.status, "CONFIRMED");
  assert.equal(s2.data.order.status, "SENT_TO_KITCHEN");
  assert.equal(s3.data.order.status, "ACCEPTED");
  assert.equal(s4.data.order.status, "PREPARING");
  assert.equal(s5.data.order.status, "READY");
  assert.equal(s6.data.order.status, "COMPLETED");
  assert.equal(s6.data.order.payment_status, "Paid");
});

test("10. Invalid order status transitions and wrong role transitions are rejected", async () => {
  const created = await api("POST", "/api/orders", {
    customer_name: "Kabir",
    client_request_id: "req-invalid-010",
    items: [{ id: 6, qty: 1 }],
  });
  const token = created.data.order.token;

  // Skipping steps: PLACED -> READY is invalid (400)
  const badJump = await api("PATCH", `/api/orders/${token}/status`, { status: "READY" }, kitchenToken);
  assert.equal(badJump.status, 400);

  // Kitchen cannot CONFIRMED an order (403)
  const wrongRole = await api("PATCH", `/api/orders/${token}/status`, { status: "CONFIRMED" }, kitchenToken);
  assert.equal(wrongRole.status, 403);
});

test("11. Order cancellation works before preparation and blocks further changes", async () => {
  const created = await api("POST", "/api/orders", {
    customer_name: "Dev",
    client_request_id: "req-cancel-011",
    items: [{ id: 6, qty: 1 }],
  });
  const token = created.data.order.token;

  const cancelled = await api("PATCH", `/api/orders/${token}/status`, { status: "CANCELLED" }, staffToken);
  const afterCancel = await api("PATCH", `/api/orders/${token}/status`, { status: "CONFIRMED" }, staffToken);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.order.status, "CANCELLED");
  assert.equal(afterCancel.status, 400);
});

test("12. Real-time Socket.IO broadcasts order:created and order:updated events", async () => {
  const socket = ioClient(baseUrl, { transports: ["websocket"] });
  await new Promise((resolve) => socket.on("connect", resolve));

  const createdPromise = new Promise((resolve) => socket.once("order:created", resolve));
  const postRes = await api("POST", "/api/orders", {
    customer_name: "Neha",
    client_request_id: "req-socket-012",
    items: [{ id: 2, qty: 1 }],
  });
  const socketCreated = await createdPromise;
  assert.equal(socketCreated.token, postRes.data.order.token);

  const updatedPromise = new Promise((resolve) => socket.once("order:updated", resolve));
  await api("PATCH", `/api/orders/${postRes.data.order.token}/status`, { status: "CONFIRMED" }, staffToken);
  const socketUpdated = await updatedPromise;
  assert.equal(socketUpdated.status, "CONFIRMED");

  socket.disconnect();
});

test("13. Recipe endpoint returns verified recipe and 404 when recipe is missing", async () => {
  const ok = await api("GET", "/api/recipes/1");
  assert.equal(ok.status, 200);
  assert.equal(ok.data.configured, true);
  assert.ok(ok.data.recipe.ingredients.length > 0);

  // Add new menu item without recipe -> GET /api/recipes/:id returns 404 clear message
  const added = await api(
    "POST",
    "/api/menu",
    { name: "Matcha Cold Brew", price: 189 },
    adminToken
  );
  const missing = await api("GET", `/api/recipes/${added.data.item.id}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.data.configured, false);
  assert.match(missing.data.error, /Recipe not configured/);
});

test("14. Preparing an order automatically deducts recipe ingredients from inventory", async () => {
  const milkBefore = await Inventory.findOne({ sku: "INV-MILK" }).lean();
  const created = await api("POST", "/api/orders", {
    customer_name: "Tara",
    client_request_id: "req-inv-014",
    items: [{ id: 3, qty: 2 }], // 2x Iced Latte -> 2 * 200ml = 400ml milk
  });
  const token = created.data.order.token;

  await api("PATCH", `/api/orders/${token}/status`, { status: "CONFIRMED" }, staffToken);
  await api("PATCH", `/api/orders/${token}/status`, { status: "SENT_TO_KITCHEN" }, staffToken);
  await api("PATCH", `/api/orders/${token}/status`, { status: "ACCEPTED" }, kitchenToken);
  await api("PATCH", `/api/orders/${token}/status`, { status: "PREPARING" }, kitchenToken);

  const milkAfter = await Inventory.findOne({ sku: "INV-MILK" }).lean();
  assert.equal(milkAfter.quantity, milkBefore.quantity - 400);
});

test("15. Inventory update triggers low-stock alert when stock drops below threshold", async () => {
  const invRes = await api("GET", "/api/inventory", null, staffToken);
  const beans = invRes.data.items.find((i) => i.sku === "INV-BEANS");
  assert.ok(beans);

  const patchRes = await api(
    "PATCH",
    `/api/inventory/${beans._id}`,
    { quantity: 500 }, // threshold is 1000g
    staffToken
  );
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.data.item.isLowStock, true);

  const afterRes = await api("GET", "/api/inventory", null, staffToken);
  assert.ok(afterRes.data.low_stock_alerts.some((i) => i.sku === "INV-BEANS"));
});

test("16. Sales analytics calculates menu sales, additions, and subtracted purchases accurately", async () => {
  await api(
    "POST",
    "/api/daily-adjustments",
    { entry_type: "addition", amount: 100, note: "Extra syrup pack" },
    staffToken
  );
  await api(
    "POST",
    "/api/daily-adjustments",
    { entry_type: "purchase", amount: 200, note: "Fresh milk purchase" },
    staffToken
  );

  const { status, data } = await api("GET", "/api/analytics/sales", null, staffToken);
  assert.equal(status, 200);
  assert.equal(
    data.daily_sales.net_daily_sales,
    data.daily_sales.gross_daily_sales - data.daily_sales.purchases_total
  );
  assert.ok(data.daily_sales.purchases_total >= 200);
});

test("17. Day closing generates and persists closing bill in MongoDB", async () => {
  const { status, data } = await api("POST", "/api/daily-closings", {}, staffToken);
  assert.equal(status, 201);
  assert.match(data.bill.bill_no, /^CLS-/);
  const saved = await DailyClosing.findOne({ billNo: data.bill.bill_no });
  assert.ok(saved);
});

test("18. RAG assistant retrieves verified recipe and live sales without hallucinating", async () => {
  const recipeRes = await api("POST", "/api/rag/ask", { query: "Cranberry Cold Brew recipe" });
  assert.equal(recipeRes.status, 200);
  assert.match(recipeRes.data.answer, /120ml 18-hr Cold Brew Concentrate/);
  assert.ok(recipeRes.data.sources.length > 0);

  const salesRes = await api("POST", "/api/rag/ask", { query: "What is today's net sales?" });
  assert.equal(salesRes.status, 200);
  assert.match(salesRes.data.answer, /Net Sales Rs\./);
});

test("19. MCP server executes tools and validates inputs strictly", async () => {
  const menuRpc = await handleRpcRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "search_menu", arguments: { query: "Hazelnut" }, context: { role: "customer" } },
  });
  const parsed = JSON.parse(menuRpc.result.content[0].text);
  assert.equal(parsed.count, 1);

  const badToken = await handleRpcRequest({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "get_order_status", arguments: { token: "INVALID" }, context: { role: "customer" } },
  });
  assert.equal(badToken.result.isError, true);

  const missingRecipe = await handleRpcRequest({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "get_recipe", arguments: { itemId: "non-existent" }, context: { role: "staff" } },
  });
  assert.equal(missingRecipe.result.isError, true);
});

test("20. MCP enforces role-based access control on inventory and sales tools", async () => {
  const denied = await handleRpcRequest({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "get_daily_sales_summary", arguments: {}, context: { role: "customer" } },
  });
  assert.equal(denied.result.isError, true);
  assert.match(denied.result.content[0].text, /Access denied/);

  const allowed = await handleRpcRequest({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "get_inventory_status", arguments: {}, context: { role: "staff" } },
  });
  assert.equal(allowed.result.isError, undefined);
  const invPayload = JSON.parse(allowed.result.content[0].text);
  assert.equal(invPayload.totalItems, 8);
});

test("21. OpenClaw provides read-only assistance and gates sensitive edits behind human approval", async () => {
  const readOnly = await api(
    "POST",
    "/api/openclaw/ask",
    { prompt: "Give me daily analytics briefing" },
    staffToken
  );
  assert.equal(readOnly.status, 200);
  assert.equal(readOnly.data.mode, "read_only");
  assert.match(readOnly.data.answer, /OpenClaw Daily Briefing/);

  const reqEdit = await api(
    "POST",
    "/api/openclaw/ask",
    { prompt: "change price of Iced Latte to 145" },
    staffToken
  );
  assert.equal(reqEdit.status, 200);
  assert.equal(reqEdit.data.mode, "approval_required");
  const approvalId = reqEdit.data.approval.approvalId;

  // Before approval, Iced Latte price must still be 139
  const beforeItem = await MenuItem.findOne({ legacyId: 3 }).lean();
  assert.equal(beforeItem.price, 139);

  // Kitchen cannot approve sensitive price changes (403)
  const kitchenTry = await api(
    "POST",
    "/api/openclaw/approve",
    { approvalId, approved: true },
    kitchenToken
  );
  assert.equal(kitchenTry.status, 403);

  // Admin approves -> price updates to 145
  const approved = await api(
    "POST",
    "/api/openclaw/approve",
    { approvalId, approved: true },
    adminToken
  );
  assert.equal(approved.status, 200);
  assert.equal(approved.data.executed, true);
  const afterItem = await MenuItem.findOne({ legacyId: 3 }).lean();
  assert.equal(afterItem.price, 145);
});

test("22. n8n webhook sends authenticated HMAC-signed payload and handles failure gracefully", async () => {
  let receivedHeaders = null;
  let receivedBody = "";

  const mockN8n = http.createServer((req, res) => {
    receivedHeaders = req.headers;
    req.on("data", (chunk) => {
      receivedBody += chunk;
    });
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((resolve) => mockN8n.listen(0, "127.0.0.1", resolve));
  const { port } = mockN8n.address();

  const delivery = await triggerN8nWorkflow(
    "order.ready",
    { token: "BS-201" },
    `http://127.0.0.1:${port}/webhook`
  );
  await new Promise((resolve) => mockN8n.close(resolve));

  assert.equal(delivery.delivered, true);
  assert.equal(delivery.statusCode, 200);
  assert.equal(receivedHeaders["x-brewsync-event"], "order.ready");

  const expectedSig = `sha256=${signPayload(receivedBody, receivedHeaders["x-brewsync-timestamp"])}`;
  assert.equal(receivedHeaders["x-brewsync-signature"], expectedSig);

  // Invalid webhook URL handled gracefully without throwing
  const badDelivery = await triggerN8nWorkflow("order.ready", { token: "BS-201" }, "not-a-url");
  assert.equal(badDelivery.delivered, false);
});
