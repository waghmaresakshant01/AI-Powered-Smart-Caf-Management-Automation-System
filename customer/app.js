/**
 * BrewSync AI — Customer Ordering Script
 * Handles menu rendering, cart state, checkout, and live order tracking.
 */

const state = {
  menu: [],
  cart: {}, // { [itemId]: qty }
  activeOrderToken: null,
  pollTimer: null,
};

const els = {
  menuGrid: document.getElementById("menuGrid"),
  navCartCount: document.getElementById("navCartCount"),
  floatingCart: document.getElementById("floatingCart"),
  floatingCount: document.getElementById("floatingCount"),
  floatingTotal: document.getElementById("floatingTotal"),
  drawerBackdrop: document.getElementById("drawerBackdrop"),
  orderDrawer: document.getElementById("orderDrawer"),
  drawerCartView: document.getElementById("drawerCartView"),
  drawerStatusView: document.getElementById("drawerStatusView"),
  cartItemsList: document.getElementById("cartItemsList"),
  checkoutForm: document.getElementById("checkoutForm"),
  drawerTotal: document.getElementById("drawerTotal"),
  customerName: document.getElementById("customerName"),
  serviceType: document.getElementById("serviceType"),
  formError: document.getElementById("formError"),
  placeOrderBtn: document.getElementById("placeOrderBtn"),
  ticketToken: document.getElementById("ticketToken"),
  ticketMeta: document.getElementById("ticketMeta"),
  ticketStepTrack: document.getElementById("ticketStepTrack"),
  ticketStatus: document.getElementById("ticketStatus"),
  ticketEta: document.getElementById("ticketEta"),
  ticketItems: document.getElementById("ticketItems"),
};

function formatRupees(amount) {
  return `₹${amount}`;
}

function getCartEntries() {
  return state.menu
    .filter((item) => (state.cart[item.id] || 0) > 0)
    .map((item) => ({ ...item, qty: state.cart[item.id] }));
}

function updateQty(itemId, delta) {
  const next = Math.max(0, (state.cart[itemId] || 0) + delta);
  if (next === 0) {
    delete state.cart[itemId];
  } else {
    state.cart[itemId] = next;
  }
  renderMenu();
  renderCartUI();
}

function renderMenu() {
  els.menuGrid.innerHTML = state.menu
    .map((item) => {
      const qty = state.cart[item.id] || 0;
      const unavailable = !item.available;

      const actionHtml = unavailable
        ? `<span class="prep-tag">Sold Out</span>`
        : qty > 0
          ? `<div class="qty-control" aria-label="Quantity for ${item.name}">
               <button type="button" data-action="dec" data-id="${item.id}" aria-label="Decrease">−</button>
               <span>${qty}</span>
               <button type="button" data-action="inc" data-id="${item.id}" aria-label="Increase">+</button>
             </div>`
          : `<button type="button" class="btn btn-primary add-btn" data-action="inc" data-id="${item.id}">+ Add</button>`;

      return `
        <article class="menu-card reveal is-visible">
          <div class="menu-img-wrap">
            <img src="${item.image}" alt="${item.name}" loading="lazy" />
            <span class="price-pill">${formatRupees(item.price)}</span>
          </div>
          <div class="menu-body">
            <h3>${item.name}</h3>
            <p class="menu-note">${item.note}</p>
            <div class="menu-footer">
              <span class="prep-tag">~${item.prep_minutes} min prep</span>
              ${actionHtml}
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderCartUI() {
  const entries = getCartEntries();
  const totalCount = entries.reduce((sum, item) => sum + item.qty, 0);
  const totalPrice = entries.reduce((sum, item) => sum + item.price * item.qty, 0);

  if (totalCount > 0) {
    els.navCartCount.textContent = String(totalCount);
    els.navCartCount.hidden = false;
    els.floatingCount.textContent = `${totalCount} item${totalCount > 1 ? "s" : ""}`;
    els.floatingTotal.textContent = formatRupees(totalPrice);
    els.floatingCart.hidden = false;
  } else {
    els.navCartCount.hidden = true;
    els.floatingCart.hidden = true;
  }

  if (entries.length === 0) {
    els.cartItemsList.innerHTML = `
      <div class="empty-cart">
        Your cup tray is empty.<br />Add a drink from the six-cup menu to begin.
      </div>
    `;
    els.checkoutForm.hidden = true;
    return;
  }

  els.cartItemsList.innerHTML = entries
    .map(
      (item) => `
      <div class="cart-item">
        <div>
          <div class="cart-item-name">${item.name}</div>
          <div class="cart-item-price">${formatRupees(item.price)} × ${item.qty} = ${formatRupees(item.price * item.qty)}</div>
        </div>
        <div class="qty-control">
          <button type="button" data-action="dec" data-id="${item.id}" aria-label="Decrease">−</button>
          <span>${item.qty}</span>
          <button type="button" data-action="inc" data-id="${item.id}" aria-label="Increase">+</button>
        </div>
      </div>
    `
    )
    .join("");

  els.drawerTotal.textContent = formatRupees(totalPrice);
  els.checkoutForm.hidden = false;
}

function openDrawer() {
  els.drawerBackdrop.hidden = false;
  els.orderDrawer.classList.add("open");
  els.orderDrawer.setAttribute("aria-hidden", "false");
}

function closeDrawer() {
  els.drawerBackdrop.hidden = true;
  els.orderDrawer.classList.remove("open");
  els.orderDrawer.setAttribute("aria-hidden", "true");
}

function renderOrderTicket(order) {
  els.drawerCartView.hidden = true;
  els.drawerStatusView.hidden = false;

  els.ticketToken.textContent = `#${order.token}`;
  els.ticketMeta.textContent = `${order.customer_name} · ${order.service_type} · ${order.created_at}`;
  els.ticketStatus.textContent = order.status;
  els.ticketStatus.setAttribute("data-status", order.status);

  const stepOrder = ["Pending", "Preparing", "Ready"];
  const currentIdx = order.status === "Completed" ? 3 : stepOrder.indexOf(order.status);
  if (els.ticketStepTrack) {
    els.ticketStepTrack.querySelectorAll("span").forEach((pill, idx) => {
      pill.classList.remove("active", "done");
      if (idx < currentIdx) pill.classList.add("done");
      else if (idx === currentIdx) pill.classList.add("active");
    });
  }

  if (order.status === "Ready") {
    els.ticketEta.textContent = "Your coffee is ready at the counter!";
  } else if (order.status === "Completed") {
    els.ticketEta.textContent = "Picked up — thank you for visiting All That's Coffee.";
  } else {
    els.ticketEta.textContent = `Estimated prep time: ~${order.estimated_minutes} mins`;
  }

  const extraLine =
    order.additional_amount > 0
      ? `<li><span>+ Additional (${order.additional_note || "Extra"})</span><strong>${formatRupees(order.additional_amount)}</strong></li>`
      : "";

  els.ticketItems.innerHTML =
    order.items
      .map((item) => `<li><span>${item.qty} × ${item.name}</span><strong>${formatRupees(item.subtotal)}</strong></li>`)
      .join("") +
    extraLine +
    `<li><span>Total</span><strong>${formatRupees(order.total_amount)}</strong></li>`;
}

function startOrderPolling(token) {
  stopOrderPolling();
  state.pollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(token)}`);
      if (!res.ok) return;
      const data = await res.json();
      renderOrderTicket(data.order);
      if (data.order.status === "Completed") {
        stopOrderPolling();
      }
    } catch {
      // Ignore transient polling errors
    }
  }, 4000);
}

function stopOrderPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function handleCheckout(event) {
  event.preventDefault();
  const entries = getCartEntries();
  if (entries.length === 0) return;

  const customerName = els.customerName.value.trim();
  if (!customerName) {
    els.formError.textContent = "Please enter your name.";
    els.formError.hidden = false;
    return;
  }

  els.formError.hidden = true;
  els.placeOrderBtn.disabled = true;
  els.placeOrderBtn.textContent = "Sending Order...";

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: customerName,
        service_type: els.serviceType.value,
        items: entries.map((item) => ({ id: item.id, qty: item.qty })),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Could not place order.");
    }

    state.cart = {};
    state.activeOrderToken = data.order.token;
    renderMenu();
    renderCartUI();
    renderOrderTicket(data.order);
    startOrderPolling(data.order.token);
  } catch (err) {
    els.formError.textContent = err.message;
    els.formError.hidden = false;
  } finally {
    els.placeOrderBtn.disabled = false;
    els.placeOrderBtn.textContent = "Place Order";
  }
}

function handleQtyClicks(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const id = Number(button.dataset.id);
  const delta = button.dataset.action === "inc" ? 1 : -1;
  updateQty(id, delta);
}

function initFloatingParallax() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const hero = document.getElementById("home");
  const layers = document.querySelectorAll("[data-depth]");
  if (!hero || layers.length === 0) return;

  hero.addEventListener("mousemove", (event) => {
    const rect = hero.getBoundingClientRect();
    const relX = (event.clientX - rect.left) / rect.width - 0.5;
    const relY = (event.clientY - rect.top) / rect.height - 0.5;
    layers.forEach((el) => {
      const depth = Number(el.dataset.depth || 12);
      el.style.transform = `translate3d(${relX * depth}px, ${relY * depth}px, 0)`;
    });
  });

  hero.addEventListener("mouseleave", () => {
    layers.forEach((el) => {
      el.style.transform = "translate3d(0, 0, 0)";
    });
  });
}

function initScrollReveal() {
  const targets = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) {
    targets.forEach((el) => el.classList.add("is-visible"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12 }
  );
  targets.forEach((el) => io.observe(el));
}

async function init() {
  initFloatingParallax();
  initScrollReveal();
  const res = await fetch("/api/menu");
  const data = await res.json();
  state.menu = data.items || [];
  renderMenu();
  renderCartUI();

  els.menuGrid.addEventListener("click", handleQtyClicks);
  els.cartItemsList.addEventListener("click", handleQtyClicks);

  document.getElementById("openOrderBtn").addEventListener("click", openDrawer);
  document.getElementById("heroOrderBtn").addEventListener("click", openDrawer);
  document.getElementById("floatingOrderBtn").addEventListener("click", openDrawer);
  document.getElementById("closeDrawerBtn").addEventListener("click", closeDrawer);
  els.drawerBackdrop.addEventListener("click", closeDrawer);

  els.checkoutForm.addEventListener("submit", handleCheckout);
  document.getElementById("newOrderBtn").addEventListener("click", () => {
    stopOrderPolling();
    state.activeOrderToken = null;
    els.drawerStatusView.hidden = true;
    els.drawerCartView.hidden = false;
    renderCartUI();
    closeDrawer();
  });
}

init();
