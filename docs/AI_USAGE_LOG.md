# Mandatory AI Usage Log — BrewSync AI

**Student Project:** BrewSync AI (JDCOEM End-to-End Technology Project — Activity 1)  
**Policy:** Genuine record of AI tools used, exact tasks performed, and human verification.

| Date | AI Tool | Task / Purpose | Output Created or Modified | Human Verification Performed |
|---|---|---|---|---|
| 2026-12-13 | Antigravity AI Assistant | Built initial `/customer` and `/staff` UI, All That's Coffee palette, floating hero, and daily ledger prototype. | `customer/*`, `staff/*`, initial `server.py` | Verified local server routes, responsive layout, and closing bill modal fix (`[hidden]`). |
| 2026-12-13 | Nano Banana (`image-generator`) | Generated 7 studio coffee visuals matched to `#F4EBDD` Warm Cream backdrop. | `public/images/*.jpg` (7 files) | Visually inspected each generated image for color consistency and zero text artifacts. |
| 2026-12-14 | Antigravity AI Assistant | Migrated backend to Node.js + Express + MongoDB/Mongoose + Socket.IO; created 6 core models + ledger models; added RBAC auth and `/kitchen` display. | `package.json`, `src/config/db.js`, `src/models/*`, `src/middleware/auth.js`, `src/services/cafeService.js`, `src/server.js`, `kitchen/*` | Executed `npm run seed`, inspected MongoDB collections, and verified `/customer`, `/staff`, `/kitchen` live. |
| 2026-12-14 | Antigravity AI Assistant | Built grounded RAG service, OpenClaw human-approval agent, 6-tool RBAC MCP server, HMAC-signed n8n dispatcher + 4 workflows, 22 Node.js tests, and docs. | `src/services/ragService.js`, `src/services/openclawService.js`, `src/services/n8nService.js`, `src/mcp/mcpServer.js`, `integrations/*`, `tests/brewsync.test.js`, `docs/*` | Executed `node --test tests/brewsync.test.js` (22/22 passed against real MongoDB, Express, and Socket.IO) and live `curl` checks on `/api/rag/ask`. |
