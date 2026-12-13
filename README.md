# BrewSync AI — All That's Coffee, Nagpur

An individual **JDCOEM B.Tech Data Science End-to-End Technology Project**: a minimal, modern café ordering and management web application inspired by **All That's Coffee, Nagpur**.

## 5 Core Functional Modules
1. **Customer Ordering & Live Tracking (`/customer`)** — Minimal floating-hero storefront, six-cup menu, cart drawer, and real-time order token tracking.
2. **Barista Queue & Order Management (`/staff`)** — Live order workflow (`Pending → Preparing → Ready → Completed`) with per-order extra charges (`+ ₹ Extra`).
3. **Daily Sales, Purchase Ledger & Closing Bill (`/staff`)** — Tracks today's menu sales, `+ Additional Amounts`, `− Subtracted Purchases`, Net Daily Sales, and generates a printable script-style Closing Bill (`POST /api/daily-closings`).
4. **Dynamic Menu Management (`/staff`)** — Publish new drinks (`POST /api/menu`), adjust prices, and toggle item availability (`PATCH /api/menu/<id>`).
5. **BrewSync AI (RAG + MCP + n8n)** — Local TF-IDF RAG assistant (`POST /api/rag/ask` in `rag_engine.py`), JSON-RPC 2.0 MCP stdio server (`mcp_server.py`), and n8n webhook automation (`integrations/n8n_daily_closing_workflow.json`).

## Quick Start
```bash
python3 server.py
```
- Customer Website: `http://127.0.0.1:8000/customer`
- Staff Console: `http://127.0.0.1:8000/staff`

## Running Tests (13 Automated Test Cases)
```bash
python3 -m unittest discover -s tests -v
```

## Documentation
- [Technical Documentation](docs/TECHNICAL_DOCUMENTATION.md)
- [Mandatory AI Usage Log](docs/AI_USAGE_LOG.md)
