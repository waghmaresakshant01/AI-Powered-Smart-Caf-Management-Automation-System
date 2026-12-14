/**
 * BrewSync AI — Complete Full-Stack Express + MongoDB + Socket.IO Server.
 * Preserves /customer and /staff frontends while adding /kitchen, RBAC auth,
 * Phase 4 REST endpoints, order lifecycle state machine, and AI integrations.
 */

require("dotenv").config();
const http = require("http");
const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { Server: SocketIOServer } = require("socket.io");

const { connectDatabase } = require("./config/db");
const { ensureSeedData } = require("./seed/seedData");
const { signUserToken, authenticate, authorize } = require("./middleware/auth");

const User = require("./models/User");
const MenuItem = require("./models/MenuItem");
const Order = require("./models/Order");
const Recipe = require("./models/Recipe");
const Inventory = require("./models/Inventory");
const Payment = require("./models/Payment");
const { DailyAdjustment, DailyClosing } = require("./models/DailyLedger");

const {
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
} = require("./services/cafeService");
const { answerRagQuery } = require("./services/ragService");
const { triggerN8nWorkflow, getIntegrationStatus } = require("./services/n8nService");
const { askOpenClaw, resolveApproval, listPendingApprovals } = require("./services/openclawService");

const ROOT_DIR = path.resolve(__dirname, "..");

let readyPromise = null;
async function ensureReady() {
  if (mongoose.connection.readyState === 1 && readyPromise) {
    return readyPromise;
  }
  readyPromise = (async () => {
    await connectDatabase();
    await ensureSeedData();
  })().catch((err) => {
    readyPromise = null;
    throw err;
  });
  return readyPromise;
}

function createApp(ioRef = null) {
  const app = express();
  const emit = (event, payload) => {
    if (ioRef && ioRef.current) {
      ioRef.current.emit(event, payload);
    }
  };

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(
    cors({
      origin: process.env.CORS_ORIGIN || true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));

  // Static assets & interfaces
  app.use("/images", express.static(path.join(ROOT_DIR, "public", "images")));
  app.use("/customer", express.static(path.join(ROOT_DIR, "customer")));
  app.use("/staff", express.static(path.join(ROOT_DIR, "staff")));
  app.use("/kitchen", express.static(path.join(ROOT_DIR, "kitchen")));

  app.get("/", (_req, res) => {
    res.redirect("/customer");
  });

  app.get("/api/health", async (_req, res) => {
    try {
      await ensureReady();
      res.json({
        status: "ok",
        database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
        service: "brewsync-ai",
      });
    } catch (err) {
      res.status(503).json({ status: "error", database: "disconnected", error: err.message });
    }
  });

  // Ensure MongoDB connection & seed data on serverless cold starts
  app.use("/api", async (_req, _res, next) => {
    try {
      await ensureReady();
      next();
    } catch (err) {
      next(err);
    }
  });

  // --- AUTHENTICATION & RBAC ---
  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const email = String(req.body.email || "").trim().toLowerCase();
      const password = String(req.body.password || "");
      if (!email || !password) {
        return res.status(400).json({ error: "Email and password are required." });
      }

      const user = await User.findOne({ email, active: true });
      if (!user) {
        return res.status(401).json({ error: "Invalid email or password." });
      }

      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        return res.status(401).json({ error: "Invalid email or password." });
      }

      const token = signUserToken(user);
      res.json({
        token,
        user: { id: String(user._id), name: user.name, email: user.email, role: user.role },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const name = String(req.body.name || "").trim();
      const email = String(req.body.email || "").trim().toLowerCase();
      const password = String(req.body.password || "");
      if (!name || !email || password.length < 6) {
        return res.status(400).json({ error: "Name, email, and password (min 6 chars) required." });
      }
      if (await User.exists({ email })) {
        return res.status(409).json({ error: "Email already registered." });
      }
      const passwordHash = await bcrypt.hash(password, 10);
      const user = await User.create({ name, email, passwordHash, role: "customer" });
      const token = signUserToken(user);
      res.status(201).json({
        token,
        user: { id: String(user._id), name: user.name, email: user.email, role: user.role },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/auth/me", authenticate, (req, res) => {
    res.json({ user: req.user });
  });

  // --- MENU ROUTES ---
  app.get("/api/menu", async (req, res, next) => {
    try {
      const q = String(req.query.q || "").trim();
      const filter = q
        ? {
            $or: [
              { name: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") },
              { note: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") },
            ],
          }
        : {};
      const rows = await MenuItem.find(filter).sort({ legacyId: 1 }).lean();
      res.json({ items: rows.map(formatMenuItemForClient) });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/menu/:id", async (req, res, next) => {
    try {
      const idParam = req.params.id.trim();
      const filter = Number.isInteger(Number(idParam))
        ? { legacyId: Number(idParam) }
        : { slug: idParam };
      const item = await MenuItem.findOne(filter).lean();
      if (!item) {
        return res.status(404).json({ error: "Menu item not found." });
      }
      res.json({ item: formatMenuItemForClient(item) });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/menu", authenticate, authorize("staff", "admin"), async (req, res, next) => {
    try {
      const name = String(req.body.name || "").trim();
      const price = Number(req.body.price || 0);
      const prepMinutes = Math.max(
        1,
        Math.min(30, Number(req.body.prep_minutes || req.body.prepMinutes || 4))
      );
      const note = String(req.body.note || "").trim() || "Freshly crafted café signature beverage.";
      const image = String(req.body.image || "").trim() || "/images/iced-latte.jpg";

      if (!name || !Number.isFinite(price) || price <= 0) {
        return res.status(400).json({ error: "Item name and valid price are required." });
      }

      const baseSlug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "menu-item";
      let slug = baseSlug;
      let suffix = 2;
      while (await MenuItem.exists({ slug })) {
        slug = `${baseSlug}-${suffix}`;
        suffix += 1;
      }

      const legacyId = await nextMenuLegacyId();
      const created = await MenuItem.create({
        legacyId,
        slug,
        name: name.slice(0, 60),
        price: Math.round(price),
        note: note.slice(0, 180),
        prepMinutes,
        image,
        available: true,
      });

      const formatted = formatMenuItemForClient(created);
      emit("menu:updated", formatted);
      res.status(201).json({ item: formatted });
    } catch (err) {
      next(err);
    }
  });

  app.patch("/api/menu/:id", authenticate, authorize("staff", "admin"), async (req, res, next) => {
    try {
      const idParam = req.params.id;
      const filter = Number.isInteger(Number(idParam))
        ? { legacyId: Number(idParam) }
        : { _id: idParam };
      const updates = {};

      if (req.body.price !== undefined) {
        if (!["admin", "staff"].includes(req.user.role)) {
          return res.status(403).json({ error: "Not authorized to update prices." });
        }
        const price = Number(req.body.price);
        if (!Number.isFinite(price) || price <= 0) {
          return res.status(400).json({ error: "Price must be a positive number." });
        }
        updates.price = Math.round(price);
      }
      if (req.body.available !== undefined) {
        updates.available = Boolean(req.body.available);
      }

      const updated = await MenuItem.findOneAndUpdate(filter, updates, { new: true }).lean();
      if (!updated) {
        return res.status(404).json({ error: "Menu item not found." });
      }
      const formatted = formatMenuItemForClient(updated);
      emit("menu:updated", formatted);
      res.json({ item: formatted });
    } catch (err) {
      next(err);
    }
  });

  // --- RECIPES ROUTES ---
  app.get("/api/recipes", async (_req, res, next) => {
    try {
      const recipes = await Recipe.find({}).sort({ legacyMenuId: 1 }).lean();
      res.json({ recipes });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/recipes/:id", async (req, res, next) => {
    try {
      const idParam = req.params.id.trim();
      const query = Number.isInteger(Number(idParam))
        ? { legacyMenuId: Number(idParam) }
        : { slug: idParam };
      const recipe = await Recipe.findOne(query).lean();
      if (!recipe) {
        return res.status(404).json({
          error: "Recipe not configured for this menu item.",
          configured: false,
        });
      }
      res.json({ recipe, configured: true });
    } catch (err) {
      next(err);
    }
  });

  // --- INVENTORY ROUTES ---
  app.get("/api/inventory", authenticate, authorize("staff", "kitchen", "admin"), async (_req, res, next) => {
    try {
      const rows = await Inventory.find({}).sort({ sku: 1 });
      const items = rows.map((r) => r.toJSON());
      const lowStockAlerts = items.filter((i) => i.isLowStock);
      res.json({ items, low_stock_alerts: lowStockAlerts });
    } catch (err) {
      next(err);
    }
  });

  app.patch("/api/inventory/:id", authenticate, authorize("staff", "admin"), async (req, res, next) => {
    try {
      const idParam = req.params.id.trim();
      const filter = idParam.startsWith("INV-") ? { sku: idParam } : { _id: idParam };
      const inv = await Inventory.findOne(filter);
      if (!inv) {
        return res.status(404).json({ error: "Inventory item not found." });
      }

      if (req.body.quantity !== undefined) {
        const q = Number(req.body.quantity);
        if (!Number.isFinite(q) || q < 0) {
          return res.status(400).json({ error: "Quantity must be >= 0." });
        }
        inv.quantity = q;
      }
      if (req.body.lowStockThreshold !== undefined) {
        const th = Number(req.body.lowStockThreshold);
        if (!Number.isFinite(th) || th < 0) {
          return res.status(400).json({ error: "Threshold must be >= 0." });
        }
        inv.lowStockThreshold = th;
      }
      inv.lastUpdatedBy = req.user.email;
      await inv.save();

      const itemJson = inv.toJSON();
      if (itemJson.isLowStock) {
        emit("inventory:low_stock", { items: [itemJson] });
        triggerN8nWorkflow("inventory.low_stock", { items: [itemJson] }).catch(() => {});
      }
      res.json({ item: itemJson });
    } catch (err) {
      next(err);
    }
  });

  // --- ORDERS ROUTES ---
  app.get("/api/orders", authenticate, authorize("staff", "kitchen", "admin"), async (_req, res, next) => {
    try {
      const [orders, insights, dailySales] = await Promise.all([
        Order.find({}).sort({ _id: -1 }).limit(50).lean(),
        computeStaffInsights(),
        computeDailySales(),
      ]);
      res.json({
        orders: orders.map(formatOrderForClient),
        insights,
        daily_sales: dailySales,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/orders/:id", async (req, res, next) => {
    try {
      const param = req.params.id.trim();
      const query = /^BS-\d+$/i.test(param) ? { token: param.toUpperCase() } : { _id: param };
      const order = await Order.findOne(query).lean();
      if (!order) {
        return res.status(404).json({ error: "Order not found." });
      }
      res.json({ order: formatOrderForClient(order) });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/orders", async (req, res, next) => {
    try {
      const customerName = String(req.body.customer_name || req.body.customerName || "").trim();
      const serviceType = String(
        req.body.service_type || req.body.serviceType || "Counter Pickup"
      ).trim();
      const specialInstructions = String(
        req.body.special_instructions || req.body.specialInstructions || ""
      ).trim();
      const clientRequestId = String(
        req.body.client_request_id || req.body.clientRequestId || ""
      ).trim();
      const paymentMethod = ["Cash", "UPI", "Card"].includes(req.body.payment_method)
        ? req.body.payment_method
        : "Pending";
      const requestedItems = req.body.items;

      if (!customerName || !Array.isArray(requestedItems) || requestedItems.length === 0) {
        return res
          .status(400)
          .json({ error: "Customer name and at least one menu item are required." });
      }

      // Duplicate order prevention: same clientRequestId OR identical recent order within 15s
      if (clientRequestId) {
        const dupById = await Order.findOne({ clientRequestId }).lean();
        if (dupById) {
          return res.status(409).json({
            error: `Duplicate order prevented. Order #${dupById.token} already exists.`,
            order: formatOrderForClient(dupById),
          });
        }
      }

      const menuDocs = await MenuItem.find({ available: true }).lean();
      const menuByLegacyId = new Map(menuDocs.map((m) => [m.legacyId, m]));

      const lineItems = [];
      let menuSubtotal = 0;
      let totalPrep = 0;

      for (const entry of requestedItems) {
        const itemId = Number(entry.id || 0);
        const qty = Number(entry.qty || 0);
        const menuDoc = menuByLegacyId.get(itemId);
        if (!menuDoc || !Number.isInteger(qty) || qty <= 0) continue;

        const subtotal = menuDoc.price * qty;
        menuSubtotal += subtotal;
        totalPrep = Math.max(totalPrep, menuDoc.prepMinutes) + (qty - 1);
        lineItems.push({
          menuItem: menuDoc._id,
          id: menuDoc.legacyId,
          name: menuDoc.name,
          price: menuDoc.price,
          qty,
          subtotal,
        });
      }

      if (lineItems.length === 0) {
        return res.status(400).json({ error: "No valid available items selected." });
      }

      const fifteenSecondsAgo = new Date(Date.now() - 15000);
      const recentSame = await Order.findOne({
        customerName,
        menuSubtotal,
        createdAt: { $gte: fifteenSecondsAgo },
      }).lean();
      if (
        recentSame &&
        JSON.stringify(recentSame.items.map((i) => [i.id, i.qty])) ===
          JSON.stringify(lineItems.map((i) => [i.id, i.qty]))
      ) {
        return res.status(409).json({
          error: `Duplicate order prevented. Order #${recentSame.token} was just placed.`,
          order: formatOrderForClient(recentSame),
        });
      }

      const lastOrder = await Order.findOne({}).sort({ _id: -1 }).lean();
      const lastNum = lastOrder?.token ? Number(lastOrder.token.replace("BS-", "")) || 200 : 200;
      const token = `BS-${lastNum + 1}`;
      const { orderDate, timeLabel } = getTodayParts();
      const estimatedMinutes = Math.min(Math.max(totalPrep, 3), 15);

      const createdOrder = await Order.create({
        token,
        customerName: customerName.slice(0, 60),
        serviceType: serviceType.slice(0, 40),
        specialInstructions: specialInstructions.slice(0, 160),
        clientRequestId,
        items: lineItems,
        menuSubtotal,
        additionalAmount: 0,
        additionalNote: "",
        totalAmount: menuSubtotal,
        estimatedMinutes,
        status: "PLACED",
        paymentMethod,
        paymentStatus: "Unpaid",
        orderDate,
        createdAtLabel: timeLabel,
      });

      await Payment.create({
        order: createdOrder._id,
        token,
        amount: menuSubtotal,
        method: paymentMethod === "Pending" ? "UPI" : paymentMethod,
        status: "Pending",
        recordedBy: "customer",
      });

      const formatted = formatOrderForClient(createdOrder);
      emit("order:created", formatted);
      triggerN8nWorkflow("order.placed", formatted).catch(() => {});
      res.status(201).json({ order: formatted });
    } catch (err) {
      next(err);
    }
  });

  // Strict State-Machine Transition Route (Phase 4 & 5)
  app.patch(
    "/api/orders/:id/status",
    authenticate,
    authorize("staff", "kitchen", "admin"),
    async (req, res, next) => {
      try {
        const param = req.params.id.trim();
        const query = /^BS-\d+$/i.test(param) ? { token: param.toUpperCase() } : { _id: param };
        const existing = await Order.findOne(query);
        if (!existing) {
          return res.status(404).json({ error: "Order not found." });
        }

        const nextStatus = String(req.body.status || "").trim().toUpperCase();
        if (!VALID_STATUSES.includes(nextStatus)) {
          return res.status(400).json({ error: `Invalid order status '${nextStatus}'.` });
        }

        const allowedNext = ALLOWED_TRANSITIONS[existing.status] || [];
        if (!allowedNext.includes(nextStatus)) {
          return res.status(400).json({
            error: `Invalid transition from ${existing.status} to ${nextStatus}. Allowed: ${
              allowedNext.join(", ") || "none"
            }.`,
          });
        }

        const allowedRoles = STATUS_ALLOWED_ROLES[nextStatus] || ["admin"];
        if (!allowedRoles.includes(req.user.role)) {
          return res.status(403).json({
            error: `Role '${req.user.role}' cannot move order to '${nextStatus}'.`,
          });
        }

        existing.status = nextStatus;

        let lowStockAlerts = [];
        if (nextStatus === "PREPARING") {
          lowStockAlerts = await deductInventoryForOrder(existing, req.user.email);
        }
        if (nextStatus === "COMPLETED" && existing.paymentStatus !== "Paid") {
          existing.paymentStatus = "Paid";
          if (existing.paymentMethod === "Pending") existing.paymentMethod = "Cash";
          await Payment.findOneAndUpdate(
            { order: existing._id },
            { status: "Paid", method: existing.paymentMethod, paidAt: new Date(), recordedBy: req.user.email }
          );
        }

        await existing.save();

        const formatted = formatOrderForClient(existing);
        emit("order:updated", formatted);
        if (nextStatus === "READY") {
          triggerN8nWorkflow("order.ready", formatted).catch(() => {});
        }
        if (lowStockAlerts.length > 0) {
          emit("inventory:low_stock", { items: lowStockAlerts });
          triggerN8nWorkflow("inventory.low_stock", { items: lowStockAlerts }).catch(() => {});
        }

        res.json({ order: formatted, low_stock_alerts: lowStockAlerts });
      } catch (err) {
        next(err);
      }
    }
  );

  // Per-Order Extras & Payment Recording (Staff/Admin)
  app.patch(
    "/api/orders/:token",
    authenticate,
    authorize("staff", "admin"),
    async (req, res, next) => {
      try {
        const token = req.params.token.trim().toUpperCase();
        const existing = await Order.findOne({ token });
        if (!existing) {
          return res.status(404).json({ error: "Order not found." });
        }

        if (req.body.add_amount !== undefined) {
          const delta = Number(req.body.add_amount || 0);
          if (!Number.isFinite(delta) || delta <= 0) {
            return res.status(400).json({ error: "Additional amount must be > 0." });
          }
          existing.additionalAmount += Math.round(delta);
          const notePiece = String(req.body.additional_note || "").trim() || "Extra";
          existing.additionalNote = existing.additionalNote
            ? `${existing.additionalNote}, ${notePiece}`.slice(0, 100)
            : notePiece.slice(0, 100);
        }

        if (req.body.payment_status !== undefined || req.body.payment_method !== undefined) {
          const method = ["Cash", "UPI", "Card"].includes(req.body.payment_method)
            ? req.body.payment_method
            : existing.paymentMethod === "Pending"
              ? "Cash"
              : existing.paymentMethod;
          const payStatus = req.body.payment_status === "Paid" ? "Paid" : existing.paymentStatus;
          existing.paymentMethod = method;
          existing.paymentStatus = payStatus;
          await Payment.findOneAndUpdate(
            { order: existing._id },
            {
              method,
              status: payStatus === "Paid" ? "Paid" : "Pending",
              paidAt: payStatus === "Paid" ? new Date() : null,
              recordedBy: req.user.email,
            }
          );
        }

        existing.totalAmount = existing.menuSubtotal + existing.additionalAmount;
        await existing.save();

        await Payment.findOneAndUpdate(
          { order: existing._id },
          { amount: existing.totalAmount }
        );

        const formatted = formatOrderForClient(existing);
        emit("order:updated", formatted);
        res.json({ order: formatted });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- ANALYTICS & DAILY LEDGER ---
  app.get("/api/analytics/sales", authenticate, authorize("staff", "admin"), async (_req, res, next) => {
    try {
      const analytics = await computeSalesAnalytics();
      res.json(analytics);
    } catch (err) {
      next(err);
    }
  });

  app.post(
    "/api/daily-adjustments",
    authenticate,
    authorize("staff", "admin"),
    async (req, res, next) => {
      try {
        const amount = Number(req.body.amount || 0);
        const rawType = String(req.body.entry_type || "addition").trim().toLowerCase();
        const entryType = rawType === "purchase" ? "purchase" : "addition";
        const defaultNote = entryType === "purchase" ? "Supply Purchase" : "Additional Counter Sale";
        const note = String(req.body.note || "").trim() || defaultNote;

        if (!Number.isFinite(amount) || amount <= 0) {
          return res.status(400).json({ error: "Amount must be greater than Rs.0." });
        }

        const { orderDate, timeLabel } = getTodayParts();
        await DailyAdjustment.create({
          amount: Math.round(amount),
          note: note.slice(0, 80),
          entryType,
          adjustmentDate: orderDate,
          createdAtLabel: timeLabel,
        });

        const [dailySales, insights] = await Promise.all([
          computeDailySales(),
          computeStaffInsights(),
        ]);
        res.status(201).json({ daily_sales: dailySales, insights });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    "/api/daily-adjustments/:id",
    authenticate,
    authorize("staff", "admin"),
    async (req, res, next) => {
      try {
        await DailyAdjustment.findByIdAndDelete(req.params.id);
        const [dailySales, insights] = await Promise.all([
          computeDailySales(),
          computeStaffInsights(),
        ]);
        res.json({ daily_sales: dailySales, insights });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    "/api/daily-closings",
    authenticate,
    authorize("staff", "admin"),
    async (_req, res, next) => {
      try {
        const now = new Date();
        const { dateLabel, timeLabel } = getTodayParts(now);
        const daily = await computeDailySales();
        const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
          now.getDate()
        ).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(
          now.getMinutes()
        ).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;

        const bill = {
          bill_no: `CLS-${stamp}`,
          cafe: "All That's Coffee × BrewSync AI",
          location: "Civil Lines, Nagpur",
          date_label: dateLabel,
          closed_at: timeLabel,
          daily_sales: daily,
        };

        await DailyClosing.create({
          billNo: bill.bill_no,
          closingDate: daily.date,
          closedAt: timeLabel,
          grossSales: daily.gross_daily_sales,
          purchasesTotal: daily.purchases_total,
          netSales: daily.net_daily_sales,
          billSnapshot: bill,
        });

        triggerN8nWorkflow("daily.closed", bill).catch(() => {});
        res.status(201).json({ bill, daily_sales: await computeDailySales() });
      } catch (err) {
        next(err);
      }
    }
  );

  // --- AI INTEGRATIONS (RAG, OPENCLAW, n8n STATUS) ---
  app.post("/api/rag/ask", async (req, res, next) => {
    try {
      const query = String(req.body.query || "").trim();
      if (!query) {
        return res.status(400).json({ error: "Query text is required." });
      }
      const result = await answerRagQuery(query);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post(
    "/api/openclaw/ask",
    authenticate,
    authorize("staff", "kitchen", "admin"),
    async (req, res, next) => {
      try {
        const prompt = String(req.body.prompt || req.body.query || "").trim();
        if (!prompt) {
          return res.status(400).json({ error: "Prompt is required." });
        }
        const result = await askOpenClaw(prompt, req.user);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    "/api/openclaw/approvals",
    authenticate,
    authorize("staff", "admin"),
    (_req, res) => {
      res.json({ approvals: listPendingApprovals() });
    }
  );

  app.post(
    "/api/openclaw/approve",
    authenticate,
    authorize("staff", "admin"),
    async (req, res, next) => {
      try {
        const approvalId = String(req.body.approvalId || "").trim();
        const approved = Boolean(req.body.approved);
        const result = await resolveApproval(approvalId, approved, req.user);
        if (!result.found) {
          return res.status(404).json({ error: result.error });
        }
        if (result.forbidden) {
          return res.status(403).json({ error: result.error });
        }
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    "/api/integrations/status",
    authenticate,
    authorize("staff", "admin"),
    (_req, res) => {
      res.json({
        n8n: getIntegrationStatus(),
        rag: { configured: true, mode: "local-tfidf-mongodb" },
        mcp: { configured: true, entry: "src/mcp/mcpServer.js" },
        openclaw: { configured: true, pendingApprovals: listPendingApprovals().length },
        gemini: { configured: Boolean(process.env.GEMINI_API_KEY) },
      });
    }
  );

  app.use((err, _req, res, _next) => {
    console.error("API Error:", err);
    res.status(500).json({ error: err.message || "Internal server error" });
  });

  return app;
}

function createHttpAndSocketServer() {
  const ioRef = { current: null };
  const app = createApp(ioRef);
  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: process.env.CORS_ORIGIN || true, credentials: true },
  });
  ioRef.current = io;
  return { app, httpServer, io };
}

async function startServer() {
  await connectDatabase();
  await ensureSeedData();
  const port = Number(process.env.PORT || 8000);
  const host = process.env.HOST || "0.0.0.0";
  const { httpServer } = createHttpAndSocketServer();
  return new Promise((resolve) => {
    httpServer.listen(port, host, () => {
      console.log(`BrewSync AI (Express + MongoDB + Socket.IO) at http://127.0.0.1:${port}/customer`);
      resolve(httpServer);
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

const app = createApp();
app.createApp = createApp;
app.createHttpAndSocketServer = createHttpAndSocketServer;
app.startServer = startServer;

module.exports = app;
