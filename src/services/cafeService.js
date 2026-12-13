/**
 * Shared café service helpers: order lifecycle state machine, recipe-driven
 * inventory deduction, daily sales & subtracted purchases, and analytics.
 */

const MenuItem = require("../models/MenuItem");
const Order = require("../models/Order");
const Recipe = require("../models/Recipe");
const Inventory = require("../models/Inventory");
const { DailyAdjustment, DailyClosing } = require("../models/DailyLedger");

const VALID_STATUSES = [
  "PLACED",
  "CONFIRMED",
  "SENT_TO_KITCHEN",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "COMPLETED",
  "CANCELLED",
];

const ALLOWED_TRANSITIONS = {
  PLACED: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["SENT_TO_KITCHEN", "CANCELLED"],
  SENT_TO_KITCHEN: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY"],
  READY: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

const STATUS_ALLOWED_ROLES = {
  CONFIRMED: ["staff", "admin"],
  SENT_TO_KITCHEN: ["staff", "admin"],
  ACCEPTED: ["kitchen", "admin"],
  PREPARING: ["kitchen", "admin"],
  READY: ["kitchen", "admin"],
  COMPLETED: ["staff", "admin"],
  CANCELLED: ["staff", "admin"],
};

function getTodayParts(date = new Date()) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const orderDate = `${yyyy}-${mm}-${dd}`;
  const dateLabel = date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timeLabel = date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return { orderDate, dateLabel, timeLabel };
}

function formatMenuItemForClient(doc) {
  return {
    _id: doc._id,
    id: doc.legacyId,
    slug: doc.slug,
    name: doc.name,
    price: doc.price,
    note: doc.note,
    prep_minutes: doc.prepMinutes,
    prepMinutes: doc.prepMinutes,
    image: doc.image,
    available: doc.available ? 1 : 0,
  };
}

function formatOrderForClient(doc) {
  return {
    _id: doc._id,
    id: String(doc._id),
    token: doc.token,
    customer_name: doc.customerName,
    customerName: doc.customerName,
    service_type: doc.serviceType,
    serviceType: doc.serviceType,
    special_instructions: doc.specialInstructions || "",
    specialInstructions: doc.specialInstructions || "",
    items: doc.items,
    menu_subtotal: doc.menuSubtotal,
    additional_amount: doc.additionalAmount,
    additional_note: doc.additionalNote,
    total_amount: doc.totalAmount,
    totalAmount: doc.totalAmount,
    estimated_minutes: doc.estimatedMinutes,
    status: doc.status,
    payment_method: doc.paymentMethod || "Pending",
    paymentMethod: doc.paymentMethod || "Pending",
    payment_status: doc.paymentStatus,
    paymentStatus: doc.paymentStatus,
    order_date: doc.orderDate,
    created_at: doc.createdAtLabel,
  };
}

async function deductInventoryForOrder(orderDoc, updatedBy = "kitchen") {
  if (orderDoc.inventoryDeducted) {
    return [];
  }

  const lowStockAlerts = [];
  const touchedIds = new Set();

  for (const line of orderDoc.items || []) {
    const recipe = await Recipe.findOne({ legacyMenuId: line.id }).lean();
    if (!recipe || !Array.isArray(recipe.ingredients)) continue;

    for (const ing of recipe.ingredients) {
      if (!ing.inventoryItem) continue;
      const inv = await Inventory.findById(ing.inventoryItem);
      if (!inv) continue;

      const usedQty = Number(ing.quantity || 0) * Number(line.qty || 1);
      inv.quantity = Math.max(0, Number((inv.quantity - usedQty).toFixed(2)));
      inv.lastUpdatedBy = updatedBy;
      await inv.save();

      if (inv.quantity <= inv.lowStockThreshold && !touchedIds.has(String(inv._id))) {
        touchedIds.add(String(inv._id));
        lowStockAlerts.push(inv.toJSON());
      }
    }
  }

  orderDoc.inventoryDeducted = true;
  return lowStockAlerts;
}

async function computeDailySales(targetDate) {
  const { orderDate, dateLabel } = getTodayParts();
  const dateIso = targetDate || orderDate;

  const [orders, adjustmentsRows, lastClosing] = await Promise.all([
    Order.find({ orderDate: dateIso, status: { $ne: "CANCELLED" } })
      .sort({ _id: -1 })
      .lean(),
    DailyAdjustment.find({ adjustmentDate: dateIso }).sort({ _id: -1 }).lean(),
    DailyClosing.findOne({ closingDate: dateIso }).sort({ _id: -1 }).lean(),
  ]);

  let menuSales = 0;
  let orderAdditionalSales = 0;
  let cupsSold = 0;
  const breakdown = {};
  const orderExtras = [];

  for (const row of orders) {
    for (const item of row.items || []) {
      const qty = Number(item.qty || 0);
      const subtotal = Number(item.subtotal || 0);
      menuSales += subtotal;
      cupsSold += qty;
      if (!breakdown[item.name]) {
        breakdown[item.name] = { name: item.name, qty: 0, revenue: 0 };
      }
      breakdown[item.name].qty += qty;
      breakdown[item.name].revenue += subtotal;
    }
    const extraAmt = Number(row.additionalAmount || 0);
    if (extraAmt > 0) {
      orderAdditionalSales += extraAmt;
      orderExtras.push({
        token: row.token,
        customer_name: row.customerName,
        amount: extraAmt,
        note: row.additionalNote || "Order Extra",
      });
    }
  }

  const formatEntry = (e) => ({
    id: String(e._id),
    amount: e.amount,
    note: e.note,
    entry_type: e.entryType,
    created_at: e.createdAtLabel,
  });

  const additions = adjustmentsRows
    .filter((e) => e.entryType !== "purchase")
    .map(formatEntry);
  const purchases = adjustmentsRows
    .filter((e) => e.entryType === "purchase")
    .map(formatEntry);

  const standaloneAdditionalSales = additions.reduce((s, a) => s + a.amount, 0);
  const additionalTotal = orderAdditionalSales + standaloneAdditionalSales;
  const grossDailySales = menuSales + additionalTotal;
  const purchasesTotal = purchases.reduce((s, p) => s + p.amount, 0);
  const netDailySales = grossDailySales - purchasesTotal;

  const sortedItems = Object.values(breakdown).sort(
    (a, b) => b.qty - a.qty || b.revenue - a.revenue
  );

  return {
    date: dateIso,
    date_label: dateLabel,
    order_count: orders.length,
    cups_sold: cupsSold,
    menu_sales: menuSales,
    order_additional_sales: orderAdditionalSales,
    standalone_additional_sales: standaloneAdditionalSales,
    additional_total: additionalTotal,
    gross_daily_sales: grossDailySales,
    purchases_total: purchasesTotal,
    net_daily_sales: netDailySales,
    total_daily_sales: netDailySales,
    item_breakdown: sortedItems,
    order_extras: orderExtras,
    additions,
    purchases,
    adjustments: additions,
    last_closing: lastClosing
      ? { closed_at: lastClosing.closedAt, net_sales: lastClosing.netSales }
      : null,
  };
}

async function computeStaffInsights() {
  const [orders, adjustments] = await Promise.all([
    Order.find({ status: { $ne: "CANCELLED" } }).sort({ _id: -1 }).lean(),
    DailyAdjustment.find({}).lean(),
  ]);

  const counts = {
    PLACED: 0,
    CONFIRMED: 0,
    SENT_TO_KITCHEN: 0,
    ACCEPTED: 0,
    PREPARING: 0,
    READY: 0,
    COMPLETED: 0,
  };
  const drinkCounts = {};
  let totalRevenue = 0;

  for (const adj of adjustments) {
    totalRevenue += adj.entryType === "purchase" ? -adj.amount : adj.amount;
  }

  for (const row of orders) {
    if (counts[row.status] !== undefined) counts[row.status] += 1;
    totalRevenue += Number(row.totalAmount || 0);
    for (const item of row.items || []) {
      drinkCounts[item.name] = (drinkCounts[item.name] || 0) + Number(item.qty || 0);
    }
  }

  const drinkKeys = Object.keys(drinkCounts);
  const topDrink =
    drinkKeys.length > 0
      ? drinkKeys.sort((a, b) => drinkCounts[b] - drinkCounts[a])[0]
      : "Cranberry Cold Brew";
  const topQty = drinkCounts[topDrink] || 0;
  const activeQueue =
    counts.PLACED +
    counts.CONFIRMED +
    counts.SENT_TO_KITCHEN +
    counts.ACCEPTED +
    counts.PREPARING;

  const recommendation =
    topQty > 0
      ? `${topDrink} leads demand (${topQty} cup${topQty !== 1 ? "s" : ""} ordered). Keep cold-brew / espresso prep ready for ${activeQueue} active ticket(s).`
      : "No orders yet today. Cranberry Cold Brew & Hazelnut Latte are featured highlights.";

  return {
    counts,
    active_queue: activeQueue,
    total_revenue: totalRevenue,
    top_drink: topDrink,
    recommendation,
  };
}

async function computeSalesAnalytics() {
  const [dailySales, insights, lowStockItems] = await Promise.all([
    computeDailySales(),
    computeStaffInsights(),
    Inventory.find({}).lean(),
  ]);
  const lowAlerts = lowStockItems
    .filter((i) => i.quantity <= i.lowStockThreshold)
    .map((i) => ({
      id: String(i._id),
      sku: i.sku,
      name: i.name,
      quantity: i.quantity,
      unit: i.unit,
      lowStockThreshold: i.lowStockThreshold,
    }));

  return {
    daily_sales: dailySales,
    insights,
    low_stock_count: lowAlerts.length,
    low_stock_items: lowAlerts,
  };
}

async function nextMenuLegacyId() {
  const top = await MenuItem.findOne({}).sort({ legacyId: -1 }).lean();
  return (top?.legacyId || 0) + 1;
}

module.exports = {
  VALID_STATUSES,
  ALLOWED_TRANSITIONS,
  STATUS_ALLOWED_ROLES,
  getTodayParts,
  formatMenuItemForClient,
  formatOrderForClient,
  deductInventoryForOrder,
  computeDailySales,
  computeStaffInsights,
  computeSalesAnalytics,
  nextMenuLegacyId,
};
