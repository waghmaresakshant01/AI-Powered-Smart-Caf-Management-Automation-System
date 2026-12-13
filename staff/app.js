/**
 * BrewSync AI — Staff Console Script
 * Full-stack JWT auth, order lifecycle management, Cash/UPI payments,
 * daily sales & subtracted purchases, inventory, recipes, RAG & OpenClaw.
 */

const TOKEN_KEY = "brewsync_staff_token";
const USER_KEY = "brewsync_staff_user";

const staffState = {
  token: localStorage.getItem(TOKEN_KEY) || "",
  user: JSON.parse(localStorage.getItem(USER_KEY) || "null"),
  filter: "active",
  aiMode: "rag",
  orders: [],
  menu: [],
  inventory: [],
  dailySales: null,
  expandedExtraToken: null,
};

const STAFF_ACTIONS = {
  PLACED: [
    { next: "CONFIRMED", label: "Confirm Order", style: "btn-primary" },
    { next: "CANCELLED", label: "Cancel", style: "btn-outline" },
  ],
  CONFIRMED: [
    { next: "SENT_TO_KITCHEN", label: "Send to Kitchen", style: "btn-primary" },
    { next: "CANCELLED", label: "Cancel", style: "btn-outline" },
  ],
  SENT_TO_KITCHEN: [
    { next: "CANCELLED", label: "Cancel", style: "btn-outline" },
  ],
  READY: [
    { next: "COMPLETED", label: "Complete Order", style: "btn-primary" },
  ],
};

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (staffState.token) {
    headers.Authorization = `Bearer ${staffState.token}`;
  }
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    logoutStaff();
    throw new Error("Session expired. Please sign in again.");
  }
  return res;
}

function setAuthUI() {
  const loggedIn = Boolean(staffState.token && staffState.user);
  document.getElementById("staffLoginSection").hidden = loggedIn;
  document.getElementById("staffDashboardMain").hidden = !loggedIn;
  document.getElementById("logoutBtn").hidden = !loggedIn;
  const pill = document.getElementById("staffUserPill");
  if (loggedIn) {
    pill.textContent = `${staffState.user.name} (${staffState.user.role})`;
    pill.hidden = false;
  } else {
    pill.hidden = true;
  }
}

function logoutStaff() {
  staffState.token = "";
  staffState.user = null;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  setAuthUI();
}

async function loginStaff(email, password) {
  const errEl = document.getElementById("loginError");
  errEl.hidden = true;
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    errEl.textContent = data.error || "Login failed.";
    errEl.hidden = false;
    return;
  }
  if (!["staff", "admin"].includes(data.user.role)) {
    errEl.textContent = `Role '${data.user.role}' cannot access Staff Console.`;
    errEl.hidden = false;
    return;
  }
  staffState.token = data.token;
  staffState.user = data.user;
  localStorage.setItem(TOKEN_KEY, data.token);
  localStorage.setItem(USER_KEY, JSON.stringify(data.user));
  setAuthUI();
  await loadData();
}

async function loadData() {
  if (!staffState.token) return;
  try {
    const [ordersRes, menuRes, invRes, intRes] = await Promise.all([
      apiFetch("/api/orders"),
      apiFetch("/api/menu"),
      apiFetch("/api/inventory"),
      apiFetch("/api/integrations/status"),
    ]);

    const [ordersData, menuData, invData, intData] = await Promise.all([
      ordersRes.json(),
      menuRes.json(),
      invRes.json(),
      intRes.json(),
    ]);

    staffState.orders = ordersData.orders || [];
    staffState.menu = menuData.items || [];
    staffState.inventory = invData.items || [];
    staffState.dailySales = ordersData.daily_sales || null;

    const insights = ordersData.insights || {};
    document.getElementById("activeCount").textContent = String(insights.active_queue || 0);
    document.getElementById("readyCount").textContent = String(insights.counts?.READY || 0);
    document.getElementById("salesTotal").textContent = `₹${insights.total_revenue || 0}`;
    document.getElementById("aiRecommendation").textContent =
      insights.recommendation || "Ready for incoming orders.";

    renderDailySales();
    renderOrders();
    renderInventory(invData.low_stock_alerts || []);
    renderMenuControls();
    renderIntegrationStatus(intData);
  } catch (err) {
    console.warn("Staff load error:", err.message);
  }
}

function renderIntegrationStatus(status) {
  const row = document.getElementById("integrationsStatusRow");
  if (!row || !status) return;
  const items = [
    `RAG: ${status.rag?.configured ? "Ready" : "Off"}`,
    `OpenClaw: ${status.openclaw?.configured ? "Active (Approval Gate)" : "Off"}`,
    `MCP: ${status.mcp?.configured ? "Ready (Stdio)" : "Off"}`,
    `n8n: ${status.n8n?.configured ? "Webhook Configured" : "Webhook Not Set"}`,
  ];
  row.innerHTML = items.map((t) => `<span class="rag-source-pill">${t}</span>`).join("");
}

function renderDailySales() {
  const daily = staffState.dailySales;
  if (!daily) return;

  const closingNote = daily.last_closing ? ` · Last closed ${daily.last_closing.closed_at}` : "";
  document.getElementById("dailyDateLabel").textContent = `Today · ${daily.date_label}${closingNote}`;
  document.getElementById("dailyTotalSales").textContent = `₹${daily.net_daily_sales}`;
  document.getElementById("dailyOrdersCups").textContent = `${daily.order_count} / ${daily.cups_sold}`;
  document.getElementById("dailyMenuSales").textContent = `₹${daily.menu_sales}`;
  document.getElementById("dailyAdditionalSales").textContent = `₹${daily.additional_total}`;
  document.getElementById("dailyPurchasesTotal").textContent = `−₹${daily.purchases_total}`;

  const parts = [];
  if (daily.item_breakdown && daily.item_breakdown.length > 0) {
    parts.push(
      `<strong>Items Sold:</strong> ` +
        daily.item_breakdown.map((i) => `${i.qty}× ${i.name} (₹${i.revenue})`).join(" · ")
    );
  }
  parts.push(
    `<strong>Gross Sales:</strong> ₹${daily.gross_daily_sales} − <strong>Purchases:</strong> ₹${daily.purchases_total} = <strong>Net: ₹${daily.net_daily_sales}</strong>`
  );
  document.getElementById("dailyBreakdown").innerHTML = parts.join("<br />");

  const ledgerEntries = [
    ...(daily.purchases || []).map((p) => ({ ...p, kind: "purchase" })),
    ...(daily.additions || []).map((a) => ({ ...a, kind: "addition" })),
  ];

  const ledgerEl = document.getElementById("ledgerList");
  ledgerEl.innerHTML = ledgerEntries
    .map(
      (entry) => `
      <div class="ledger-row">
        <div class="ledger-left">
          <span class="ledger-badge ${entry.kind}">${entry.kind === "purchase" ? "Purchase (−)" : "Addition (+)"}</span>
          <strong>${entry.note}</strong>
          <span class="order-meta">${entry.created_at}</span>
        </div>
        <div class="ledger-right">
          <strong class="${entry.kind === "purchase" ? "text-deduct" : ""}">
            ${entry.kind === "purchase" ? "−" : "+"}₹${entry.amount}
          </strong>
          <button type="button" class="ledger-del" data-del-ledger="${entry.id}" title="Remove entry" aria-label="Remove entry">✕</button>
        </div>
      </div>
    `
    )
    .join("");
}

function renderOrders() {
  const container = document.getElementById("ordersList");
  const filtered =
    staffState.filter === "active"
      ? staffState.orders.filter((o) => !["COMPLETED", "CANCELLED"].includes(o.status))
      : staffState.orders;

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No ${staffState.filter} orders right now. Orders placed on /customer appear here live.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((order) => {
      const itemsText = order.items.map((i) => `${i.qty}× ${i.name}`).join(", ");
      const actions = (STAFF_ACTIONS[order.status] || [])
        .map(
          (a) =>
            `<button type="button" class="btn ${a.style} btn-sm" data-token="${order.token}" data-next="${a.next}">${a.label}</button>`
        )
        .join("");

      const payBtn =
        order.payment_status !== "Paid" && order.status !== "CANCELLED"
          ? `<button type="button" class="btn btn-outline btn-sm" data-pay-cash="${order.token}">Paid (Cash)</button>
             <button type="button" class="btn btn-outline btn-sm" data-pay-upi="${order.token}">Paid (UPI)</button>`
          : "";

      const extraBadge =
        order.additional_amount > 0
          ? `<div class="order-extra-tag">+ ₹${order.additional_amount} Additional (${order.additional_note || "Extra"})</div>`
          : "";
      const notesLine = order.special_instructions
        ? `<div class="order-extra-tag">Note: ${order.special_instructions}</div>`
        : "";
      const isExpanded = staffState.expandedExtraToken === order.token;
      const extraForm = isExpanded
        ? `<form class="order-extra-form" data-extra-form="${order.token}">
             <input type="number" min="1" max="10000" required placeholder="Add ₹" class="amount-input" name="amount" />
             <input type="text" maxlength="40" placeholder="Note (e.g. Extra shot)" class="note-input" name="note" />
             <button type="submit" class="btn btn-primary btn-sm">Save Amount</button>
             <button type="button" class="btn btn-outline btn-sm" data-cancel-extra="${order.token}">Cancel</button>
           </form>`
        : "";

      return `
        <div class="order-row">
          <div class="order-main">
            <div class="order-info">
              <strong>#${order.token} · ${order.customer_name}</strong>
              <div class="order-meta">${order.service_type} · ${order.created_at} · Total ₹${order.total_amount} · Payment: ${order.payment_status} (${order.payment_method})</div>
              <div class="order-items">${itemsText}</div>
              ${notesLine}
              ${extraBadge}
            </div>
            <div class="order-actions">
              <span class="status-tag">${order.status}</span>
              ${payBtn}
              <button type="button" class="btn btn-outline btn-sm" data-toggle-extra="${order.token}">+ ₹ Extra</button>
              ${actions}
            </div>
          </div>
          ${extraForm}
        </div>
      `;
    })
    .join("");
}

function renderInventory(lowAlerts) {
  const badge = document.getElementById("lowStockBadge");
  badge.textContent = `${lowAlerts.length} Low Stock`;
  badge.className = lowAlerts.length > 0 ? "ledger-badge purchase" : "status-tag";

  const container = document.getElementById("inventoryList");
  container.innerHTML = staffState.inventory
    .map(
      (item) => `
      <div class="menu-row ${item.isLowStock ? "low-stock-row" : ""}">
        <div>
          <strong>${item.name} (${item.sku})</strong>
          <div class="order-meta">
            Stock: <strong>${item.quantity}${item.unit}</strong> · Threshold: ${item.lowStockThreshold}${item.unit}
            ${item.isLowStock ? " · <span class='text-deduct'>LOW STOCK ALERT</span>" : ""}
          </div>
        </div>
        <div class="menu-row-actions">
          <input type="number" class="price-input" value="${item.quantity}" min="0" data-inv-qty="${item._id}" />
          <button type="button" class="btn btn-outline btn-sm" data-save-inv="${item._id}">Update Stock</button>
        </div>
      </div>
    `
    )
    .join("");
}

function renderMenuControls() {
  const container = document.getElementById("menuControls");
  container.innerHTML = staffState.menu
    .map(
      (item) => `
      <div class="menu-row">
        <div>
          <strong>${item.name}</strong>
          <div class="order-meta">${item.available ? "Available" : "Sold Out"} · ~${item.prep_minutes} min</div>
        </div>
        <div class="menu-row-actions">
          <button type="button" class="btn btn-outline btn-sm" data-view-recipe="${item.id}">Recipe</button>
          <label>
            ₹ <input type="number" class="price-input" value="${item.price}" min="20" max="2000" data-price-id="${item.id}" />
          </label>
          <button type="button" class="btn btn-outline btn-sm" data-save-price="${item.id}">Save</button>
          <button type="button" class="btn ${item.available ? "btn-primary" : "btn-outline"} btn-sm" data-toggle-id="${item.id}" data-avail="${item.available ? 0 : 1}">
            ${item.available ? "Mark Sold Out" : "Make Available"}
          </button>
        </div>
      </div>
    `
    )
    .join("");
}

function padLine(left, right, width = 42) {
  const space = Math.max(1, width - left.length - right.length);
  return `${left}${" ".repeat(space)}${right}`;
}

function formatClosingBillScript(bill) {
  const d = bill.daily_sales;
  const line = "-".repeat(42);
  const dbl = "=".repeat(42);
  const rows = [
    dbl,
    "     ALL THAT'S COFFEE x BREWSYNC AI      ",
    "           Civil Lines, Nagpur            ",
    line,
    `BILL NO : ${bill.bill_no}`,
    `DATE    : ${bill.date_label}   CLOSED: ${bill.closed_at}`,
    `ORDERS  : ${String(d.order_count).padEnd(10)} CUPS  : ${d.cups_sold}`,
    line,
    "ITEM-WISE SALES",
  ];

  if (d.item_breakdown.length === 0) {
    rows.push("  (No menu items sold today)");
  } else {
    d.item_breakdown.forEach((item) => {
      rows.push(padLine(`${item.qty}x ${item.name}`.slice(0, 30), `Rs.${item.revenue}`));
    });
  }

  if (d.order_extras.length > 0 || d.additions.length > 0) {
    rows.push(line, "ADDITIONAL AMOUNTS (+)");
    d.order_extras.forEach((ex) => {
      rows.push(padLine(`#${ex.token} ${ex.note}`.slice(0, 30), `+Rs.${ex.amount}`));
    });
    d.additions.forEach((add) => {
      rows.push(padLine(`${add.note}`.slice(0, 30), `+Rs.${add.amount}`));
    });
  }

  rows.push(
    line,
    padLine("MENU SALES", `Rs.${d.menu_sales}`),
    padLine("+ ADDITIONAL AMOUNTS", `Rs.${d.additional_total}`),
    padLine("GROSS DAILY SALES", `Rs.${d.gross_daily_sales}`),
    line,
    "LESS: ADDITIONAL PURCHASES (-)"
  );

  if (d.purchases.length === 0) {
    rows.push("  (No purchases recorded today)");
  } else {
    d.purchases.forEach((p) => {
      rows.push(padLine(`- ${p.note}`.slice(0, 30), `-Rs.${p.amount}`));
    });
  }

  rows.push(
    line,
    padLine("TOTAL PURCHASES", `-Rs.${d.purchases_total}`),
    dbl,
    padLine("NET CLOSING SALES", `Rs.${d.net_daily_sales}`),
    dbl,
    "        Thank you · BrewSync AI POS       "
  );
  return rows.join("\n");
}

function openBillModal(scriptText) {
  document.getElementById("receiptScript").textContent = scriptText;
  document.getElementById("billBackdrop").hidden = false;
  document.getElementById("billModal").hidden = false;
}

function closeBillModal() {
  document.getElementById("billBackdrop").hidden = true;
  document.getElementById("billModal").hidden = true;
}

async function updateOrderStatus(token, status) {
  const res = await apiFetch(`/api/orders/${encodeURIComponent(token)}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    const err = await res.json();
    alert(err.error || "Could not update order status.");
  }
  await loadData();
}

async function recordPayment(token, method) {
  await apiFetch(`/api/orders/${encodeURIComponent(token)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payment_method: method, payment_status: "Paid" }),
  });
  await loadData();
}

async function addOrderExtraAmount(token, amount, note) {
  await apiFetch(`/api/orders/${encodeURIComponent(token)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ add_amount: amount, additional_note: note }),
  });
  staffState.expandedExtraToken = null;
  await loadData();
}

async function updateMenuItem(id, payload) {
  await apiFetch(`/api/menu/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  await loadData();
}

async function viewRecipe(id) {
  const box = document.getElementById("recipeViewerBox");
  const res = await fetch(`/api/recipes/${id}`);
  const data = await res.json();
  if (!res.ok || !data.configured) {
    box.innerHTML = `<strong>Recipe Status:</strong> ${data.error || "Recipe not configured for this menu item."}`;
  } else {
    const r = data.recipe;
    const ing = (r.ingredients || []).map((i) => `${i.quantity}${i.unit} ${i.name}`).join(", ");
    const steps = (r.steps || []).map((s, idx) => `${idx + 1}. ${s}`).join("<br />");
    box.innerHTML = `<strong>${r.name} Recipe (~${r.prepMinutes} min)</strong><div><b>Ingredients:</b> ${ing}</div><div><b>Steps:</b><br />${steps}</div>`;
  }
  box.hidden = false;
}

async function askAiAssistant(query) {
  const box = document.getElementById("ragAnswerBox");
  const textEl = document.getElementById("ragAnswerText");
  const sourcesEl = document.getElementById("ragSources");
  const approvalEl = document.getElementById("openclawApprovalBox");
  approvalEl.hidden = true;
  approvalEl.innerHTML = "";

  try {
    const isOpenClaw = staffState.aiMode === "openclaw";
    const endpoint = isOpenClaw ? "/api/openclaw/ask" : "/api/rag/ask";
    const res = await apiFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, prompt: query }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "AI request failed.");

    textEl.textContent = data.answer || "No answer returned.";
    sourcesEl.innerHTML = (data.sources || [])
      .map((s) => `<span class="rag-source-pill">${s.title} (${s.score})</span>`)
      .join("");

    if (data.mode === "approval_required" && data.approval) {
      approvalEl.innerHTML = `
        <div class="approval-actions">
          <button type="button" class="btn btn-primary btn-sm" data-approve-id="${data.approval.approvalId}" data-approved="1">Approve &amp; Execute</button>
          <button type="button" class="btn btn-outline btn-sm" data-approve-id="${data.approval.approvalId}" data-approved="0">Reject</button>
        </div>
      `;
      approvalEl.hidden = false;
    }
  } catch (err) {
    textEl.textContent = err.message;
    sourcesEl.innerHTML = "";
  }
  box.hidden = false;
}

// Auth events
document.getElementById("staffLoginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  await loginStaff(
    document.getElementById("loginEmail").value.trim(),
    document.getElementById("loginPassword").value
  );
});
document.getElementById("demoStaffLoginBtn").addEventListener("click", () => loginStaff("staff@brewsync.local", "staff123"));
document.getElementById("demoAdminLoginBtn").addEventListener("click", () => loginStaff("admin@brewsync.local", "admin123"));
document.getElementById("logoutBtn").addEventListener("click", logoutStaff);

// Ledger & Closing Bill
document.getElementById("dailyAdjustmentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const amountInput = document.getElementById("dailyAdjAmount");
  const noteInput = document.getElementById("dailyAdjNote");
  const amount = Number(amountInput.value);
  if (!amount || amount <= 0) return;

  await apiFetch("/api/daily-adjustments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entry_type: document.getElementById("dailyEntryType").value,
      amount,
      note: noteInput.value.trim(),
    }),
  });
  amountInput.value = "";
  noteInput.value = "";
  await loadData();
});

document.getElementById("ledgerList").addEventListener("click", async (e) => {
  const delBtn = e.target.closest("button[data-del-ledger]");
  if (!delBtn) return;
  await apiFetch(`/api/daily-adjustments/${delBtn.dataset.delLedger}`, { method: "DELETE" });
  await loadData();
});

document.getElementById("closeDayBillBtn").addEventListener("click", async () => {
  const res = await apiFetch("/api/daily-closings", { method: "POST" });
  const data = await res.json();
  if (res.ok && data.bill) {
    openBillModal(formatClosingBillScript(data.bill));
    await loadData();
  }
});

document.getElementById("closeBillModalBtn").addEventListener("click", closeBillModal);
document.getElementById("closeBillBtnFooter").addEventListener("click", closeBillModal);
document.getElementById("billBackdrop").addEventListener("click", closeBillModal);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.getElementById("billModal").hidden) closeBillModal();
});
document.getElementById("printBillBtn").addEventListener("click", () => window.print());
document.getElementById("copyBillBtn").addEventListener("click", async () => {
  await navigator.clipboard.writeText(document.getElementById("receiptScript").textContent);
  const btn = document.getElementById("copyBillBtn");
  btn.textContent = "Copied!";
  setTimeout(() => { btn.textContent = "Copy Script"; }, 1500);
});

// New Menu Item
const newMenuForm = document.getElementById("newMenuForm");
document.getElementById("toggleNewItemBtn").addEventListener("click", () => { newMenuForm.hidden = !newMenuForm.hidden; });
document.getElementById("cancelNewItemBtn").addEventListener("click", () => { newMenuForm.hidden = true; });
newMenuForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    name: document.getElementById("newItemName").value.trim(),
    price: Number(document.getElementById("newItemPrice").value),
    prep_minutes: Number(document.getElementById("newItemPrep").value),
    image: document.getElementById("newItemImage").value,
    note: document.getElementById("newItemNote").value.trim(),
  };
  const res = await apiFetch("/api/menu", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.ok) {
    newMenuForm.reset();
    document.getElementById("newItemPrep").value = "4";
    newMenuForm.hidden = true;
    await loadData();
  }
});

// Orders List Clicks
document.getElementById("ordersList").addEventListener("click", async (e) => {
  const payCash = e.target.closest("button[data-pay-cash]");
  if (payCash) return recordPayment(payCash.dataset.payCash, "Cash");
  const payUpi = e.target.closest("button[data-pay-upi]");
  if (payUpi) return recordPayment(payUpi.dataset.payUpi, "UPI");

  const extraToggle = e.target.closest("button[data-toggle-extra]");
  if (extraToggle) {
    const token = extraToggle.dataset.toggleExtra;
    staffState.expandedExtraToken = staffState.expandedExtraToken === token ? null : token;
    renderOrders();
    return;
  }
  const cancelBtn = e.target.closest("button[data-cancel-extra]");
  if (cancelBtn) {
    staffState.expandedExtraToken = null;
    renderOrders();
    return;
  }
  const btn = e.target.closest("button[data-token]");
  if (btn) return updateOrderStatus(btn.dataset.token, btn.dataset.next);
});

document.getElementById("ordersList").addEventListener("submit", async (e) => {
  const form = e.target.closest("form[data-extra-form]");
  if (!form) return;
  e.preventDefault();
  const amount = Number(form.elements.amount.value);
  const note = form.elements.note.value.trim() || "Extra";
  if (amount > 0) await addOrderExtraAmount(form.dataset.extraForm, amount, note);
});

// Inventory Update
document.getElementById("inventoryList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-save-inv]");
  if (!btn) return;
  const id = btn.dataset.saveInv;
  const input = document.querySelector(`input[data-inv-qty="${id}"]`);
  await apiFetch(`/api/inventory/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quantity: Number(input.value) }),
  });
  await loadData();
});

// Menu Controls
document.getElementById("menuControls").addEventListener("click", async (e) => {
  const recipeBtn = e.target.closest("button[data-view-recipe]");
  if (recipeBtn) return viewRecipe(recipeBtn.dataset.viewRecipe);

  const saveBtn = e.target.closest("button[data-save-price]");
  if (saveBtn) {
    const id = Number(saveBtn.dataset.savePrice);
    const input = document.querySelector(`input[data-price-id="${id}"]`);
    return updateMenuItem(id, { price: Number(input.value) });
  }
  const toggleBtn = e.target.closest("button[data-toggle-id]");
  if (toggleBtn) {
    return updateMenuItem(Number(toggleBtn.dataset.toggleId), {
      available: Number(toggleBtn.dataset.avail) === 1,
    });
  }
});

// Filter & AI mode tabs
document.querySelectorAll(".tab[data-filter]").forEach((tab) => {
  tab.addEventListener("click", () => {
    staffState.filter = tab.dataset.filter;
    document.querySelectorAll(".tab[data-filter]").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    renderOrders();
  });
});

document.querySelectorAll(".tab[data-ai-mode]").forEach((tab) => {
  tab.addEventListener("click", () => {
    staffState.aiMode = tab.dataset.aiMode;
    document.querySelectorAll(".tab[data-ai-mode]").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById("aiSubmitBtn").textContent =
      staffState.aiMode === "openclaw" ? "Ask OpenClaw" : "Ask AI";
  });
});

document.getElementById("ragForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = document.getElementById("ragQueryInput").value.trim();
  if (q) await askAiAssistant(q);
});

document.getElementById("ragQuickPrompts").addEventListener("click", async (e) => {
  const chip = e.target.closest("button[data-rag-prompt]");
  if (!chip) return;
  const prompt = chip.dataset.ragPrompt;
  if (prompt.toLowerCase().includes("change price")) {
    staffState.aiMode = "openclaw";
    document.querySelectorAll(".tab[data-ai-mode]").forEach((t) => {
      t.classList.toggle("active", t.dataset.aiMode === "openclaw");
    });
    document.getElementById("aiSubmitBtn").textContent = "Ask OpenClaw";
  }
  document.getElementById("ragQueryInput").value = prompt;
  await askAiAssistant(prompt);
});

document.getElementById("openclawApprovalBox").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-approve-id]");
  if (!btn) return;
  const approvalId = btn.dataset.approveId;
  const approved = btn.dataset.approved === "1";
  const res = await apiFetch("/api/openclaw/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ approvalId, approved }),
  });
  const data = await res.json();
  document.getElementById("ragAnswerText").textContent = data.executed
    ? `Approved and executed: ${data.approval.summary}`
    : `Request ${data.approval?.status || "updated"}.`;
  document.getElementById("openclawApprovalBox").hidden = true;
  await loadData();
});

document.getElementById("refreshBtn").addEventListener("click", loadData);

if (typeof io === "function") {
  const socket = io();
  socket.on("order:created", loadData);
  socket.on("order:updated", loadData);
  socket.on("inventory:low_stock", loadData);
  socket.on("menu:updated", loadData);
}

setAuthUI();
if (staffState.token) {
  loadData();
}
setInterval(() => {
  if (staffState.token) loadData();
}, 10000);
