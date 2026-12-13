/**
 * BrewSync AI — Staff Console Script
 * Manages live queue, daily sales & subtracted purchases, new menu items, and closing bill script.
 */

const staffState = {
  filter: "active",
  orders: [],
  menu: [],
  dailySales: null,
  expandedExtraToken: null,
};

const NEXT_STATUS = {
  Pending: { next: "Preparing", label: "Start Preparing" },
  Preparing: { next: "Ready", label: "Mark Ready" },
  Ready: { next: "Completed", label: "Complete" },
};

async function loadData() {
  const [ordersRes, menuRes] = await Promise.all([fetch("/api/orders"), fetch("/api/menu")]);
  const ordersData = await ordersRes.json();
  const menuData = await menuRes.json();

  staffState.orders = ordersData.orders || [];
  staffState.menu = menuData.items || [];
  staffState.dailySales = ordersData.daily_sales || null;

  const insights = ordersData.insights || {};
  document.getElementById("activeCount").textContent = String(insights.active_queue || 0);
  document.getElementById("readyCount").textContent = String(insights.counts?.Ready || 0);
  document.getElementById("salesTotal").textContent = `₹${insights.total_revenue || 0}`;
  document.getElementById("aiRecommendation").textContent =
    insights.recommendation || "Ready for incoming orders.";

  renderDailySales();
  renderOrders();
  renderMenuControls();
}

function renderDailySales() {
  const daily = staffState.dailySales;
  if (!daily) return;

  const closingNote = daily.last_closing
    ? ` · Last closed ${daily.last_closing.closed_at}`
    : "";
  document.getElementById("dailyDateLabel").textContent =
    `Today · ${daily.date_label}${closingNote}`;
  document.getElementById("dailyTotalSales").textContent = `₹${daily.net_daily_sales}`;
  document.getElementById("dailyOrdersCups").textContent =
    `${daily.order_count} / ${daily.cups_sold}`;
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
  ].sort((a, b) => b.id - a.id);

  const ledgerEl = document.getElementById("ledgerList");
  if (ledgerEntries.length === 0) {
    ledgerEl.innerHTML = "";
    return;
  }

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
      ? staffState.orders.filter((o) => o.status !== "Completed")
      : staffState.orders;

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No ${staffState.filter} orders right now. Orders placed on /customer appear here live.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((order) => {
      const itemsText = order.items.map((i) => `${i.qty}× ${i.name}`).join(", ");
      const step = NEXT_STATUS[order.status];
      const actionBtn = step
        ? `<button type="button" class="btn btn-primary" data-token="${order.token}" data-next="${step.next}">${step.label}</button>`
        : "";
      const extraBadge =
        order.additional_amount > 0
          ? `<div class="order-extra-tag">+ ₹${order.additional_amount} Additional (${order.additional_note || "Extra"})</div>`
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
              <div class="order-meta">${order.service_type} · ${order.created_at} · Total ₹${order.total_amount}</div>
              <div class="order-items">${itemsText}</div>
              ${extraBadge}
            </div>
            <div class="order-actions">
              <span class="status-tag">${order.status}</span>
              <button type="button" class="btn btn-outline btn-sm" data-toggle-extra="${order.token}">+ ₹ Extra</button>
              ${actionBtn}
            </div>
          </div>
          ${extraForm}
        </div>
      `;
    })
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
          <label>
            ₹ <input type="number" class="price-input" value="${item.price}" min="20" max="2000" data-price-id="${item.id}" />
          </label>
          <button type="button" class="btn btn-outline" data-save-price="${item.id}">Save</button>
          <button type="button" class="btn ${item.available ? "btn-primary" : "btn-outline"}" data-toggle-id="${item.id}" data-avail="${item.available ? 0 : 1}">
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
  await fetch(`/api/orders/${encodeURIComponent(token)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  await loadData();
}

async function addOrderExtraAmount(token, amount, note) {
  await fetch(`/api/orders/${encodeURIComponent(token)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ add_amount: amount, additional_note: note }),
  });
  staffState.expandedExtraToken = null;
  await loadData();
}

async function updateMenuItem(id, payload) {
  await fetch(`/api/menu/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  await loadData();
}

document.getElementById("dailyAdjustmentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const typeSelect = document.getElementById("dailyEntryType");
  const amountInput = document.getElementById("dailyAdjAmount");
  const noteInput = document.getElementById("dailyAdjNote");
  const amount = Number(amountInput.value);
  if (!amount || amount <= 0) return;

  await fetch("/api/daily-adjustments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entry_type: typeSelect.value,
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
  await fetch(`/api/daily-adjustments/${delBtn.dataset.delLedger}`, { method: "DELETE" });
  await loadData();
});

document.getElementById("closeDayBillBtn").addEventListener("click", async () => {
  const res = await fetch("/api/daily-closings", { method: "POST" });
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
  if (e.key === "Escape" && !document.getElementById("billModal").hidden) {
    closeBillModal();
  }
});
document.getElementById("printBillBtn").addEventListener("click", () => window.print());
document.getElementById("copyBillBtn").addEventListener("click", async () => {
  const text = document.getElementById("receiptScript").textContent;
  await navigator.clipboard.writeText(text);
  const btn = document.getElementById("copyBillBtn");
  btn.textContent = "Copied!";
  setTimeout(() => {
    btn.textContent = "Copy Script";
  }, 1500);
});

const newMenuForm = document.getElementById("newMenuForm");
document.getElementById("toggleNewItemBtn").addEventListener("click", () => {
  newMenuForm.hidden = !newMenuForm.hidden;
});
document.getElementById("cancelNewItemBtn").addEventListener("click", () => {
  newMenuForm.hidden = true;
});

newMenuForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    name: document.getElementById("newItemName").value.trim(),
    price: Number(document.getElementById("newItemPrice").value),
    prep_minutes: Number(document.getElementById("newItemPrep").value),
    image: document.getElementById("newItemImage").value,
    note: document.getElementById("newItemNote").value.trim(),
  };
  const res = await fetch("/api/menu", {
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

document.getElementById("ordersList").addEventListener("click", (e) => {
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
  if (!btn) return;
  updateOrderStatus(btn.dataset.token, btn.dataset.next);
});

document.getElementById("ordersList").addEventListener("submit", async (e) => {
  const form = e.target.closest("form[data-extra-form]");
  if (!form) return;
  e.preventDefault();
  const token = form.dataset.extraForm;
  const amount = Number(form.elements.amount.value);
  const note = form.elements.note.value.trim() || "Extra";
  if (!amount || amount <= 0) return;
  await addOrderExtraAmount(token, amount, note);
});

document.getElementById("menuControls").addEventListener("click", (e) => {
  const saveBtn = e.target.closest("button[data-save-price]");
  if (saveBtn) {
    const id = Number(saveBtn.dataset.savePrice);
    const input = document.querySelector(`input[data-price-id="${id}"]`);
    updateMenuItem(id, { price: Number(input.value) });
    return;
  }

  const toggleBtn = e.target.closest("button[data-toggle-id]");
  if (toggleBtn) {
    const id = Number(toggleBtn.dataset.toggleId);
    const available = Number(toggleBtn.dataset.avail) === 1;
    updateMenuItem(id, { available });
  }
});

document.querySelector(".filter-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("button[data-filter]");
  if (!tab) return;
  staffState.filter = tab.dataset.filter;
  document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
  tab.classList.add("active");
  renderOrders();
});

document.getElementById("refreshBtn").addEventListener("click", loadData);

document.getElementById("ragForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("ragQueryInput");
  const query = input.value.trim();
  if (!query) return;

  const res = await fetch("/api/rag/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const data = await res.json();
  const box = document.getElementById("ragAnswerBox");
  document.getElementById("ragAnswerText").textContent = data.answer || "No answer returned.";
  const sources = data.sources || [];
  document.getElementById("ragSources").innerHTML = sources
    .map((s) => `<span class="rag-source-pill">${s.title} (${s.score})</span>`)
    .join("");
  box.hidden = false;
});

loadData();
setInterval(loadData, 5000);
