# AI Setup Guide — OpenClaw, n8n, RAG & MCP

## 1. RAG (Retrieval-Augmented Generation)
- Implemented in `src/services/ragService.js` (`POST /api/rag/ask`).
- Requires no external API keys to work: indexes MongoDB `Recipe`, `MenuItem`, `Inventory`, live daily sales, and `data/cafe_kb.json` using TF-IDF cosine similarity.
- Test from `/staff` under **BrewSync AI & OpenClaw Assistant** (`RAG Assistant` tab).

## 2. OpenClaw Controlled Agent
- Implemented in `src/services/openclawService.js` (`POST /api/openclaw/ask`, `POST /api/openclaw/approve`).
- Read-only prompts (daily briefing, order lookup, recipe check) return immediately.
- Sensitive prompts (e.g., `"change price of Iced Latte to 149"`, `"mark Cookie Frappe sold out"`, `"restock Fresh Chilled Milk to 15000"`) pause in `PENDING_APPROVAL` until a `staff` or `admin` user clicks **Approve & Execute**.

## 3. MCP Server (`src/mcp/mcpServer.js`)
- Run over stdio:
  ```bash
  MCP_DEFAULT_ROLE=staff node src/mcp/mcpServer.js
  ```
- Exposes `get_menu`, `search_menu`, `get_order_status`, `get_recipe`, `get_inventory_status` (`staff`/`kitchen`/`admin`), and `get_daily_sales_summary` (`staff`/`admin`).

## 4. n8n Workflows (`integrations/`)
1. Import any workflow JSON from `integrations/`:
   - `n8n_new_order_workflow.json`
   - `n8n_low_inventory_workflow.json`
   - `n8n_ready_order_workflow.json`
   - `n8n_daily_closing_workflow.json`
2. Copy the n8n Webhook URL into `.env` (`BREWSYNC_N8N_WEBHOOK_URL=...`) and set `N8N_WEBHOOK_SECRET`.
3. Every outgoing event is signed with `x-brewsync-signature: sha256=<hmac>`.
