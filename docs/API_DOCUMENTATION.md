# API Documentation — BrewSync AI

Base URL: `http://127.0.0.1:8000`

## Public Endpoints
- `GET /api/health` — Service & MongoDB status check.
- `POST /api/auth/login` — Body: `{ email, password }` → Returns `{ token, user }`.
- `POST /api/auth/register` — Registers a `customer` user.
- `GET /api/menu?q=` — List or search menu items.
- `GET /api/menu/:id` — Fetch single item by numeric `legacyId` or `slug`.
- `GET /api/recipes/:id` — Fetch verified recipe (`404` if recipe not configured).
- `POST /api/orders` — Place order (`customer_name`, `items[]`, optional `client_request_id` for duplicate prevention). Backend computes prices.
- `GET /api/orders/:id` — Track order by token (`BS-201`) or MongoDB `_id`.
- `POST /api/rag/ask` — Query grounded BrewSync RAG assistant (`{ query }`).

## Protected Endpoints (`Authorization: Bearer <JWT>`)
- `GET /api/auth/me` — Current authenticated user profile.
- `POST /api/menu` (`staff`, `admin`) — Publish a new menu item.
- `PATCH /api/menu/:id` (`staff`, `admin`) — Update price or availability.
- `GET /api/orders` (`staff`, `kitchen`, `admin`) — List orders, staff insights, and daily sales.
- `PATCH /api/orders/:id/status` (`staff`, `kitchen`, `admin`) — Validate and transition order status.
- `PATCH /api/orders/:token` (`staff`, `admin`) — Add extra amount (`add_amount`) or record Cash/UPI payment (`payment_status: "Paid"`).
- `GET /api/inventory` (`staff`, `kitchen`, `admin`) — View stock and low-stock alerts.
- `PATCH /api/inventory/:id` (`staff`, `admin`) — Update stock quantity or threshold.
- `GET /api/analytics/sales` (`staff`, `admin`) — Sales summary, item breakdown, and low-stock count.
- `POST /api/daily-adjustments` (`staff`, `admin`) — Record `+` addition or `−` purchase.
- `DELETE /api/daily-adjustments/:id` (`staff`, `admin`) — Remove a ledger entry.
- `POST /api/daily-closings` (`staff`, `admin`) — Persist and return Day Closing Bill.
- `POST /api/openclaw/ask` (`staff`, `kitchen`, `admin`) — Run read-only query or create approval request for sensitive action.
- `POST /api/openclaw/approve` (`staff`, `admin`) — Approve or reject a pending OpenClaw action.
- `GET /api/integrations/status` (`staff`, `admin`) — Real configuration and delivery status for AI modules.
