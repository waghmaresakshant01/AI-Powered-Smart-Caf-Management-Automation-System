/**
 * BrewSync AI — Kitchen Barista Display Script.
 * Receives confirmed orders from Staff, shows recipes & special instructions,
 * and advances orders: SENT_TO_KITCHEN -> ACCEPTED -> PREPARING -> READY.
 */

const K_TOKEN_KEY = "brewsync_kitchen_token";
const K_USER_KEY = "brewsync_kitchen_user";

const kitchenState = {
  token: localStorage.getItem(K_TOKEN_KEY) || "",
  user: JSON.parse(localStorage.getItem(K_USER_KEY) || "null"),
  orders: [],
};

const KITCHEN_ACTIONS = {
  SENT_TO_KITCHEN: { next: "ACCEPTED", label: "Accept Order" },
  ACCEPTED: { next: "PREPARING", label: "Start Preparing" },
  PREPARING: { next: "READY", label: "Mark Ready" },
};

async function kFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (kitchenState.token) headers.Authorization = `Bearer ${kitchenState.token}`;
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    logoutKitchen();
    throw new Error("Session expired.");
  }
  return res;
}

function updateKitchenAuthUI() {
  const loggedIn = Boolean(kitchenState.token && kitchenState.user);
  document.getElementById("kitchenLoginSection").hidden = loggedIn;
  document.getElementById("kitchenMain").hidden = !loggedIn;
  document.getElementById("kitchenLogoutBtn").hidden = !loggedIn;
  const pill = document.getElementById("kitchenUserPill");
  if (loggedIn) {
    pill.textContent = `${kitchenState.user.name} (${kitchenState.user.role})`;
    pill.hidden = false;
  } else {
    pill.hidden = true;
  }
}

function logoutKitchen() {
  kitchenState.token = "";
  kitchenState.user = null;
  localStorage.removeItem(K_TOKEN_KEY);
  localStorage.removeItem(K_USER_KEY);
  updateKitchenAuthUI();
}

async function loginKitchen(email, password) {
  const errEl = document.getElementById("kitchenLoginError");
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
  if (!["kitchen", "admin"].includes(data.user.role)) {
    errEl.textContent = `Role '${data.user.role}' cannot access Kitchen Display.`;
    errEl.hidden = false;
    return;
  }
  kitchenState.token = data.token;
  kitchenState.user = data.user;
  localStorage.setItem(K_TOKEN_KEY, data.token);
  localStorage.setItem(K_USER_KEY, JSON.stringify(data.user));
  updateKitchenAuthUI();
  await loadKitchenOrders();
}

async function loadKitchenOrders() {
  if (!kitchenState.token) return;
  try {
    const [ordersRes, invRes] = await Promise.all([
      kFetch("/api/orders"),
      kFetch("/api/inventory"),
    ]);
    const ordersData = await ordersRes.json();
    const invData = await invRes.json();

    kitchenState.orders = ordersData.orders || [];
    const incoming = kitchenState.orders.filter((o) =>
      ["SENT_TO_KITCHEN", "ACCEPTED"].includes(o.status)
    ).length;
    const preparing = kitchenState.orders.filter((o) => o.status === "PREPARING").length;
    const ready = kitchenState.orders.filter((o) => o.status === "READY").length;

    document.getElementById("kIncomingCount").textContent = String(incoming);
    document.getElementById("kPreparingCount").textContent = String(preparing);
    document.getElementById("kReadyCount").textContent = String(ready);

    const lowAlerts = invData.low_stock_alerts || [];
    document.getElementById("kLowStockBanner").textContent =
      lowAlerts.length > 0
        ? `Low-stock alert: ${lowAlerts.map((i) => `${i.name} (${i.quantity}${i.unit})`).join(", ")}`
        : "All ingredient stocks are healthy.";

    renderKitchenQueue();
  } catch (err) {
    console.warn("Kitchen load error:", err.message);
  }
}

function renderKitchenQueue() {
  const container = document.getElementById("kitchenOrdersList");
  const active = kitchenState.orders.filter((o) =>
    ["SENT_TO_KITCHEN", "ACCEPTED", "PREPARING"].includes(o.status)
  );

  if (active.length === 0) {
    container.innerHTML = `<div class="empty-state">No tickets in kitchen queue right now. Staff must confirm and send orders to kitchen.</div>`;
    return;
  }

  container.innerHTML = active
    .map((order) => {
      const action = KITCHEN_ACTIONS[order.status];
      const itemsHtml = order.items
        .map(
          (i) =>
            `<span><strong>${i.qty}×</strong> ${i.name} <button type="button" class="rag-chip" data-k-recipe="${i.id}">Recipe</button></span>`
        )
        .join(" · ");
      const notes = order.special_instructions
        ? `<div class="order-extra-tag">Special Instructions: ${order.special_instructions}</div>`
        : "";

      return `
        <div class="order-row">
          <div class="order-main">
            <div class="order-info">
              <strong>#${order.token} · ${order.customer_name}</strong>
              <div class="order-meta">${order.service_type} · ${order.created_at}</div>
              <div class="order-items">${itemsHtml}</div>
              ${notes}
            </div>
            <div class="order-actions">
              <span class="status-tag">${order.status}</span>
              ${action ? `<button type="button" class="btn btn-primary btn-sm" data-k-token="${order.token}" data-k-next="${action.next}">${action.label}</button>` : ""}
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

document.getElementById("kitchenLoginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  await loginKitchen(
    document.getElementById("kitchenEmail").value.trim(),
    document.getElementById("kitchenPassword").value
  );
});
document.getElementById("demoKitchenBtn").addEventListener("click", () => loginKitchen("kitchen@brewsync.local", "kitchen123"));
document.getElementById("kitchenLogoutBtn").addEventListener("click", logoutKitchen);
document.getElementById("kitchenRefreshBtn").addEventListener("click", loadKitchenOrders);

document.getElementById("kitchenOrdersList").addEventListener("click", async (e) => {
  const recipeBtn = e.target.closest("button[data-k-recipe]");
  if (recipeBtn) {
    const res = await fetch(`/api/recipes/${recipeBtn.dataset.kRecipe}`);
    const data = await res.json();
    const box = document.getElementById("kitchenRecipeBox");
    if (!res.ok || !data.configured) {
      box.innerHTML = `<strong>Recipe:</strong> ${data.error || "Recipe not configured for this menu item."}`;
    } else {
      const r = data.recipe;
      const ing = (r.ingredients || []).map((i) => `${i.quantity}${i.unit} ${i.name}`).join(", ");
      const steps = (r.steps || []).map((s, idx) => `${idx + 1}. ${s}`).join("<br />");
      box.innerHTML = `<strong>${r.name} Recipe</strong><div><b>Ingredients:</b> ${ing}</div><div><b>Steps:</b><br />${steps}</div>`;
    }
    box.hidden = false;
    return;
  }

  const btn = e.target.closest("button[data-k-token]");
  if (!btn) return;
  const res = await kFetch(`/api/orders/${encodeURIComponent(btn.dataset.kToken)}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: btn.dataset.kNext }),
  });
  if (!res.ok) {
    const err = await res.json();
    alert(err.error || "Could not update order.");
  }
  await loadKitchenOrders();
});

if (typeof io === "function") {
  const socket = io();
  socket.on("order:created", loadKitchenOrders);
  socket.on("order:updated", loadKitchenOrders);
  socket.on("inventory:low_stock", loadKitchenOrders);
}

updateKitchenAuthUI();
if (kitchenState.token) loadKitchenOrders();
setInterval(() => {
  if (kitchenState.token) loadKitchenOrders();
}, 10000);
