/**
 * BrewSync AI — Controlled OpenClaw Cafe Management Agent (Phase 6A).
 *
 * Security model:
 *   - Read-only assistance (sales, inventory, menu, recipe, order checks) runs immediately.
 *   - Sensitive state-changing operations (price changes, availability toggles,
 *     stock updates, day closing) NEVER execute automatically: OpenClaw creates
 *     a pending approval request that requires explicit human approval.
 */

const crypto = require("crypto");
const MenuItem = require("../models/MenuItem");
const Inventory = require("../models/Inventory");
const Order = require("../models/Order");
const { answerRagQuery } = require("./ragService");
const { computeDailySales, computeSalesAnalytics } = require("./cafeService");

const pendingApprovals = new Map();

function createApprovalRequest(action, summary, payload, requestedBy) {
  const approvalId = `OC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const entry = {
    approvalId,
    action,
    summary,
    payload,
    requestedBy,
    status: "PENDING_APPROVAL",
    createdAt: new Date().toISOString(),
  };
  pendingApprovals.set(approvalId, entry);
  return entry;
}

async function askOpenClaw(prompt, user) {
  const clean = String(prompt || "").trim();
  if (!clean) {
    return { mode: "read_only", answer: "Please enter an instruction or question for OpenClaw." };
  }

  const lower = lowerPrompt(clean);

  // Detect sensitive price update intent: e.g. "change price of Iced Latte to 149"
  const priceMatch = clean.match(/(?:change|update|set)\s+(?:the\s+)?price\s+(?:of\s+)?([a-z\s]+?)\s+(?:to|at)\s+(\d+)/i);
  if (priceMatch) {
    const targetName = priceMatch[1].trim();
    const newPrice = Number(priceMatch[2]);
    const item = await MenuItem.findOne({ name: new RegExp(targetName, "i") }).lean();
    if (!item) {
      return {
        mode: "read_only",
        answer: `Could not find menu item matching '${targetName}' for price update.`,
      };
    }
    const approval = createApprovalRequest(
      "UPDATE_MENU_PRICE",
      `Update price of ${item.name} from Rs.${item.price} to Rs.${newPrice}`,
      { legacyId: item.legacyId, name: item.name, newPrice },
      user.email
    );
    return {
      mode: "approval_required",
      answer: `OpenClaw paused before modifying menu pricing. Human approval required: ${approval.summary}.`,
      approval,
    };
  }

  // Detect sensitive availability toggle: e.g. "mark Cookie Frappe sold out" / "make Cookie Frappe available"
  const availMatch = clean.match(/(?:mark|set|make)\s+([a-z\s]+?)\s+(sold out|unavailable|available)/i);
  if (availMatch) {
    const targetName = availMatch[1].trim();
    const makeAvailable = availMatch[2].toLowerCase() === "available";
    const item = await MenuItem.findOne({ name: new RegExp(targetName, "i") }).lean();
    if (!item) {
      return {
        mode: "read_only",
        answer: `Could not find menu item matching '${targetName}'.`,
      };
    }
    const approval = createApprovalRequest(
      "TOGGLE_AVAILABILITY",
      `Set ${item.name} availability to ${makeAvailable ? "Available" : "Sold Out"}`,
      { legacyId: item.legacyId, name: item.name, available: makeAvailable },
      user.email
    );
    return {
      mode: "approval_required",
      answer: `OpenClaw requires human approval before changing menu availability: ${approval.summary}.`,
      approval,
    };
  }

  // Detect sensitive inventory restock intent: e.g. "restock Fresh Chilled Milk to 15000"
  const stockMatch = clean.match(/(?:restock|update stock|set stock)\s+(?:of\s+)?([a-z0-9\s]+?)\s+(?:to|=)\s+(\d+)/i);
  if (stockMatch) {
    const targetName = stockMatch[1].trim();
    const quantity = Number(stockMatch[2]);
    const inv = await Inventory.findOne({ name: new RegExp(targetName, "i") }).lean();
    if (!inv) {
      return {
        mode: "read_only",
        answer: `Could not find inventory item matching '${targetName}'.`,
      };
    }
    const approval = createApprovalRequest(
      "UPDATE_INVENTORY",
      `Update ${inv.name} stock from ${inv.quantity}${inv.unit} to ${quantity}${inv.unit}`,
      { inventoryId: String(inv._id), name: inv.name, quantity },
      user.email
    );
    return {
      mode: "approval_required",
      answer: `OpenClaw requires human approval before modifying inventory: ${approval.summary}.`,
      approval,
    };
  }

  // Read-only: Order status lookup
  const tokenMatch = clean.match(/BS-\d+/i);
  if (tokenMatch) {
    const order = await Order.findOne({ token: tokenMatch[0].toUpperCase() }).lean();
    if (!order) {
      return { mode: "read_only", answer: `Order ${tokenMatch[0].toUpperCase()} was not found.` };
    }
    return {
      mode: "read_only",
      answer: `Order #${order.token} (${order.customerName}) is currently ${order.status}. Total: Rs.${order.totalAmount} (${order.paymentStatus}).`,
    };
  }

  // Read-only: Analytics summary
  if (/(analytics|summary|report|low stock|briefing)/.test(lower)) {
    const analytics = await computeSalesAnalytics();
    const d = analytics.daily_sales;
    const lowMsg =
      analytics.low_stock_count > 0
        ? `Low stock (${analytics.low_stock_count}): ${analytics.low_stock_items.map((i) => i.name).join(", ")}.`
        : "All inventory items are healthy.";
    return {
      mode: "read_only",
      answer: `OpenClaw Daily Briefing (${d.date_label}): ${d.order_count} order(s), Gross Rs.${d.gross_daily_sales}, Purchases −Rs.${d.purchases_total}, Net Rs.${d.net_daily_sales}. ${lowMsg}`,
    };
  }

  // Default: Read-only RAG grounded response
  const rag = await answerRagQuery(clean);
  return {
    mode: "read_only",
    answer: rag.answer,
    sources: rag.sources,
  };
}

function lowerPrompt(str) {
  return String(str || "").toLowerCase();
}

async function resolveApproval(approvalId, approved, approverUser) {
  const entry = pendingApprovals.get(approvalId);
  if (!entry) {
    return { found: false, error: "Approval request not found or already resolved." };
  }
  if (entry.status !== "PENDING_APPROVAL") {
    return { found: false, error: `Approval request already ${entry.status}.` };
  }

  if (!["admin", "staff"].includes(approverUser.role)) {
    return {
      found: true,
      forbidden: true,
      error: `Role '${approverUser.role}' is not authorized to approve sensitive changes.`,
    };
  }

  if (!approved) {
    entry.status = "REJECTED";
    entry.resolvedBy = approverUser.email;
    return { found: true, executed: false, approval: entry };
  }

  if (entry.action === "UPDATE_MENU_PRICE") {
    await MenuItem.findOneAndUpdate(
      { legacyId: entry.payload.legacyId },
      { price: entry.payload.newPrice }
    );
  } else if (entry.action === "TOGGLE_AVAILABILITY") {
    await MenuItem.findOneAndUpdate(
      { legacyId: entry.payload.legacyId },
      { available: entry.payload.available }
    );
  } else if (entry.action === "UPDATE_INVENTORY") {
    await Inventory.findByIdAndUpdate(entry.payload.inventoryId, {
      quantity: entry.payload.quantity,
      lastUpdatedBy: approverUser.email,
    });
  }

  entry.status = "APPROVED_AND_EXECUTED";
  entry.resolvedBy = approverUser.email;
  return { found: true, executed: true, approval: entry };
}

function listPendingApprovals() {
  return Array.from(pendingApprovals.values()).filter((a) => a.status === "PENDING_APPROVAL");
}

module.exports = {
  askOpenClaw,
  resolveApproval,
  listPendingApprovals,
};
