/**
 * BrewSync AI — Model Context Protocol (MCP) Server (Node.js + MongoDB, Phase 6D).
 *
 * Implements JSON-RPC 2.0 over stdio and exports handleRpcRequest for automated tests.
 * Tools exposed:
 *   - get_menu (all roles)
 *   - search_menu (all roles)
 *   - get_order_status (all roles)
 *   - get_recipe (all roles; returns clear error if recipe not configured)
 *   - get_inventory_status (restricted: staff, kitchen, admin)
 *   - get_daily_sales_summary (restricted: staff, admin)
 */

require("dotenv").config();
const readline = require("readline");
const { connectDatabase } = require("../config/db");
const MenuItem = require("../models/MenuItem");
const Order = require("../models/Order");
const Recipe = require("../models/Recipe");
const Inventory = require("../models/Inventory");
const { computeDailySales, formatMenuItemForClient } = require("../services/cafeService");

const TOOLS = [
  {
    name: "get_menu",
    description: "List all BrewSync AI menu items and prices from MongoDB.",
    allowedRoles: ["customer", "staff", "kitchen", "admin"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "search_menu",
    description: "Search menu items by drink name or tasting note.",
    allowedRoles: ["customer", "staff", "kitchen", "admin"],
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", minLength: 1 } },
      required: ["query"],
    },
  },
  {
    name: "get_order_status",
    description: "Check live order status by order token (e.g. BS-201).",
    allowedRoles: ["customer", "staff", "kitchen", "admin"],
    inputSchema: {
      type: "object",
      properties: { token: { type: "string", minLength: 3 } },
      required: ["token"],
    },
  },
  {
    name: "get_recipe",
    description: "Retrieve verified recipe ingredients and preparation steps for a menu item.",
    allowedRoles: ["customer", "staff", "kitchen", "admin"],
    inputSchema: {
      type: "object",
      properties: { itemId: { type: "string" } },
      required: ["itemId"],
    },
  },
  {
    name: "get_inventory_status",
    description: "Inspect live stock levels and low-stock alerts (Staff/Kitchen/Admin only).",
    allowedRoles: ["staff", "kitchen", "admin"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_daily_sales_summary",
    description: "Get today's gross sales, subtracted purchases, and net total (Staff/Admin only).",
    allowedRoles: ["staff", "admin"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

async function executeTool(name, args = {}, context = {}) {
  const role = String(context.role || "customer").toLowerCase();
  const toolDef = TOOLS.find((t) => t.name === name);
  if (!toolDef) {
    throw new Error(`Unknown MCP tool: ${name}`);
  }
  if (!toolDef.allowedRoles.includes(role)) {
    throw new Error(`Access denied: role '${role}' is not permitted to invoke '${name}'.`);
  }

  if (name === "get_menu") {
    const items = await MenuItem.find({}).sort({ legacyId: 1 }).lean();
    return { items: items.map(formatMenuItemForClient) };
  }

  if (name === "search_menu") {
    const q = String(args.query || "").trim();
    if (!q) throw new Error("Validation error: 'query' must be a non-empty string.");
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const items = await MenuItem.find({ $or: [{ name: regex }, { note: regex }] })
      .sort({ legacyId: 1 })
      .lean();
    return { query: q, count: items.length, items: items.map(formatMenuItemForClient) };
  }

  if (name === "get_order_status") {
    const token = String(args.token || "").trim().toUpperCase();
    if (!/^BS-\d+$/.test(token)) {
      throw new Error("Validation error: 'token' must match format BS-<number>.");
    }
    const order = await Order.findOne({ token }).lean();
    if (!order) {
      throw new Error(`Order '${token}' not found.`);
    }
    return {
      token: order.token,
      customerName: order.customerName,
      status: order.status,
      totalAmount: order.totalAmount,
      paymentStatus: order.paymentStatus,
    };
  }

  if (name === "get_recipe") {
    const rawId = String(args.itemId || "").trim();
    if (!rawId) throw new Error("Validation error: 'itemId' is required.");
    const query = Number.isInteger(Number(rawId))
      ? { legacyMenuId: Number(rawId) }
      : { slug: rawId };
    const recipe = await Recipe.findOne(query).lean();
    if (!recipe) {
      throw new Error(`Recipe not configured for item '${rawId}'.`);
    }
    return {
      name: recipe.name,
      prepMinutes: recipe.prepMinutes,
      ingredients: recipe.ingredients,
      steps: recipe.steps,
    };
  }

  if (name === "get_inventory_status") {
    const rows = await Inventory.find({}).sort({ sku: 1 });
    const items = rows.map((r) => r.toJSON());
    return {
      totalItems: items.length,
      lowStockCount: items.filter((i) => i.isLowStock).length,
      items,
    };
  }

  if (name === "get_daily_sales_summary") {
    return await computeDailySales();
  }

  throw new Error(`Unhandled tool: ${name}`);
}

async function handleRpcRequest(request) {
  const { id, method, params = {} } = request || {};

  if (method === "notifications/initialized") {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "brewsync-mcp-node", version: "2.0.0" },
        capabilities: { tools: {} },
      },
    };
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }

  if (method === "tools/call") {
    const toolName = String(params.name || "");
    const args = params.arguments || {};
    const context = params.context || { role: process.env.MCP_DEFAULT_ROLE || "customer" };
    try {
      const payload = await executeTool(toolName, args, context);
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: { isError: true, content: [{ type: "text", text: err.message }] },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

async function serveStdio() {
  await connectDatabase();
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const req = JSON.parse(trimmed);
    const resp = await handleRpcRequest(req);
    if (resp) {
      process.stdout.write(`${JSON.stringify(resp)}\n`);
    }
  }
}

if (require.main === module) {
  serveStdio().catch((err) => {
    console.error("MCP Server error:", err);
    process.exit(1);
  });
}

module.exports = { TOOLS, executeTool, handleRpcRequest };
