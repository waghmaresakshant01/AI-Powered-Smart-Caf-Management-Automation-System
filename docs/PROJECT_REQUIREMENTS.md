# Project Requirements — BrewSync AI (JDCOEM Activity 1)

## Objective
Build an individual, genuinely functional full-stack café ordering and management web application inspired by **All That's Coffee, Nagpur**, fulfilling all 10 official JDCOEM Activity 1 evaluation criteria.

## Official Requirements Mapping
1. **Individual Full-Stack Web App:** Custom frontend (`/customer`, `/staff`, `/kitchen`), Node.js + Express backend (`src/server.js`), MongoDB database (`src/config/db.js`).
2. **Minimum 5 Functional Modules:** Implemented 6 modules — Customer Ordering, Staff Management, Kitchen Management, Menu & Recipe Management, Inventory Management, and AI Assistant.
3. **Minimum 5 REST APIs:** Implemented 19 REST endpoints across Auth, Menu, Recipes, Inventory, Orders, Analytics, Daily Ledger, RAG, OpenClaw, and Integrations.
4. **Database Models:** `User`, `MenuItem`, `Order`, `Recipe`, `Inventory`, `Payment` (plus `DailyAdjustment` & `DailyClosing` for daily accounting).
5. **Real-Time Order Lifecycle:** `PLACED → CONFIRMED → SENT_TO_KITCHEN → ACCEPTED → PREPARING → READY → COMPLETED` (plus `CANCELLED`) synced via Socket.IO.
6. **Practical AI Usage:** OpenClaw (human approval for sensitive actions), n8n (HMAC-authenticated webhooks), RAG (verified recipes + live MongoDB sales), and MCP (6 role-restricted JSON-RPC tools).
7. **Automated Testing:** 22 passing end-to-end test cases in `tests/brewsync.test.js`.
8. **GitHub & Daily Commits:** Individual Git repo on `main` with `.gitignore` protecting `.env` and local database binaries.
9. **Documentation & AI Usage Log:** Complete documentation suite under `docs/` and `README.md`.
10. **Working Demonstration:** Executable local deployment via `npm start` on `http://127.0.0.1:8000`.
