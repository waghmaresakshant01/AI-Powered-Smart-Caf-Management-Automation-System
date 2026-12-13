# BrewSync AI — Technical Documentation

**Course:** JDCOEM End-to-End Technology Project (B.Tech Data Science)  
**Brand Theme:** All That's Coffee, Nagpur (`#28382B`, `#69764D`, `#F4EBDD`, `#C5A77B`, `#4A3027`)

---

## 1. System Architecture

BrewSync AI uses a clean 3-tier architecture with zero external runtime dependencies:

1. **Presentation Layer (Frontend):**
   - `/customer` (`customer/index.html`, `customer/styles.css`, `customer/app.js`) — Minimal editorial storefront with floating animations, 6-cup menu, Order Now drawer, and live ticket polling.
   - `/staff` (`staff/index.html`, `staff/styles.css`, `staff/app.js`) — Barista queue, Daily Sales & Purchase Ledger, Closing Bill script generator, Menu Manager, and BrewSync RAG Assistant.
2. **Application & AI Service Layer (Backend):**
   - `server.py` — `ThreadingHTTPServer` REST API router, business logic, SQLite persistence, and n8n webhook dispatcher.
   - `rag_engine.py` — TF-IDF cosine-similarity retriever over `data/cafe_kb.json` augmented with live SQLite menu & daily sales metrics.
   - `mcp_server.py` — Model Context Protocol (MCP) JSON-RPC 2.0 stdio server exposing café tools (`get_menu`, `get_daily_sales`, `query_cafe_kb`, `record_purchase`).
3. **Database Layer:**
   - SQLite (`data/brewsync.db`) with 4 tables: `menu_items`, `orders`, `daily_adjustments`, and `daily_closings`.

---

## 2. Five Functional Modules

1. **Customer Ordering & Live Tracking:** Add/remove drinks, enter name and pickup/table, receive `#BS-xxx` order token, poll `/api/orders/<token>` every 4 seconds.
2. **Barista Order Queue:** View active vs. all orders, transition order status (`Pending → Preparing → Ready → Completed`), and attach per-order extras (`+ ₹ Extra`).
3. **Daily Sales, Purchase Ledger & Closing Bill:** Maintain today's `+ Additional Amounts` and `− Additional Purchases` (supplies like milk/ice), calculate `Net Sales = Gross Sales − Purchases`, and print a monospace thermal-style Day Closing Bill.
4. **Menu Management:** Add new drinks (`POST /api/menu`), update prices, and toggle `Available` / `Sold Out` live.
5. **AI & Automation Layer (RAG + MCP + n8n):** Demand insight summary, interactive RAG assistant (`POST /api/rag/ask`), MCP tool server (`mcp_server.py`), and n8n webhook workflow (`integrations/n8n_daily_closing_workflow.json`).

---

## 3. REST API Reference

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/menu` | Fetch all menu items |
| `POST` | `/api/menu` | Add a new menu item with unique slug |
| `PATCH` | `/api/menu/<id>` | Update item price or availability |
| `GET` | `/api/orders` | List orders, staff insights & daily sales |
| `POST` | `/api/orders` | Place a new customer order |
| `GET` | `/api/orders/<token>` | Fetch a single order for live tracking |
| `PATCH` | `/api/orders/<token>` | Update status or add per-order extra amount |
| `POST` | `/api/daily-adjustments` | Record `+` addition or `−` purchase |
| `DELETE` | `/api/daily-adjustments/<id>` | Remove a ledger entry |
| `POST` | `/api/daily-closings` | Calculate & store Day Closing Bill |
| `POST` | `/api/rag/ask` | Query BrewSync RAG Assistant |

---

## 4. Database Schema (SQLite)

- `menu_items (id, slug, name, price, note, prep_minutes, image, available)`
- `orders (id, token, customer_name, service_type, items_json, total_amount, estimated_minutes, status, created_at, order_date, additional_amount, additional_note)`
- `daily_adjustments (id, amount, note, entry_type, adjustment_date, created_at)`
- `daily_closings (id, closing_date, closed_at, gross_sales, purchases_total, net_sales, bill_json)`

---

## 5. AI Tools Integration (RAG, MCP & n8n)

- **RAG (`rag_engine.py`):** Tokenizes queries and computes TF-IDF cosine similarity across `data/cafe_kb.json` + live SQLite menu items, combining top-matched knowledge chunks with real-time daily sales numbers.
- **MCP (`mcp_server.py`):** Run `python3 mcp_server.py` as an MCP stdio server in any MCP-compatible client. Exposes `get_menu`, `get_daily_sales`, `query_cafe_kb`, and `record_purchase`.
- **n8n (`integrations/n8n_daily_closing_workflow.json`):** Import into n8n and set `BREWSYNC_N8N_WEBHOOK_URL` before running `python3 server.py` to forward `order.created` and `daily.closed` events automatically.

---

## 6. Testing & Verification

Run all 13 automated test cases:
```bash
python3 -m unittest discover -s tests -v
```
Tests run against an isolated temporary SQLite file and ephemeral HTTP port (`127.0.0.1:0`), leaving production data untouched.
