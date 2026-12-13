# Development Roadmap — BrewSync AI

- **Phase 1 — Project Audit & UI Foundation:** Established All That's Coffee brand palette (`#28382B`, `#69764D`, `#F4EBDD`, `#C5A77B`, `#4A3027`), minimal `/customer` storefront, `/staff` console, and custom drink visuals.
- **Phase 2 — Node.js, Express & MongoDB Migration:** Implemented Mongoose schemas (`User`, `MenuItem`, `Order`, `Recipe`, `Inventory`, `Payment`, `DailyLedger`), environment config (`.env`), and idempotent seeding (`src/seed/seedData.js`).
- **Phase 3 & 4 — Functional Modules & REST APIs:** Added JWT authentication, RBAC middleware, search (`GET /api/menu?q=`), recipes (`GET /api/recipes/:id`), inventory (`GET/PATCH /api/inventory`), sales analytics (`GET /api/analytics/sales`), and `/kitchen` display.
- **Phase 5 — Real-Time Order State Machine:** Added strict order status validation, duplicate-order prevention, recipe-driven inventory deduction, and Socket.IO broadcasts across `/customer`, `/staff`, and `/kitchen`.
- **Phase 6 — AI Integrations:** Implemented grounded RAG (`src/services/ragService.js`), controlled OpenClaw agent (`src/services/openclawService.js`), 6-tool RBAC MCP server (`src/mcp/mcpServer.js`), and HMAC-signed n8n webhooks (`src/services/n8nService.js`).
- **Phase 7–10 — Testing, Documentation & Demo:** Executed 22 automated Node.js tests (`tests/brewsync.test.js`), updated all documentation and `AI_USAGE_LOG.md`, and verified live execution.
