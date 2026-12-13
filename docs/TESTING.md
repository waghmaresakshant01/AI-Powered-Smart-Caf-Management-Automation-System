# Testing Guide & Actual Results — BrewSync AI

## How to Execute
Ensure local MongoDB (`127.0.0.1:27017`) is running, then execute:
```bash
npm test
```
Tests run against an isolated temporary MongoDB database (`brewsync_activity_test`), real Express + Socket.IO server (`127.0.0.1:0`), and a local HMAC webhook receiver, then drop the test database cleanly in `test.after`.

## Observed Test Run (`node --test tests/brewsync.test.js`)
- **Total Executed:** 22
- **Passed:** 22
- **Failed:** 0
- **Duration:** ~1.2s

### Coverage Breakdown (22 Cases)
1. Menu loading (6 seeded items & prices) — PASS
2. Single menu item lookup & 404 — PASS
3. Product search (`?q=cold brew`) — PASS
4. Empty cart / missing name validation (`400`) — PASS
5. Backend price calculation (ignores untrusted client price) — PASS
6. Duplicate order prevention (`409 Conflict` via `client_request_id`) — PASS
7. Staff auth rejection on wrong password (`401`) — PASS
8. RBAC blocks unauthenticated (`401`) and unauthorized role (`403`) — PASS
9. Full order lifecycle (`PLACED → CONFIRMED → SENT_TO_KITCHEN → ACCEPTED → PREPARING → READY → COMPLETED`) — PASS
10. Invalid transition (`400`) & wrong-role transition (`403`) rejection — PASS
11. Order cancellation & post-cancel immutability — PASS
12. Real-time Socket.IO `order:created` & `order:updated` delivery — PASS
13. Recipe retrieval & clear `404` when recipe not configured — PASS
14. Automatic recipe-driven inventory deduction on `PREPARING` — PASS
15. Manual inventory update & `isLowStock` threshold alert — PASS
16. Daily sales, `+` additions, `−` subtracted purchases, and analytics — PASS
17. Day closing bill generation & persistence (`DailyClosing`) — PASS
18. RAG retrieval (verified recipe + live sales, no hallucination) — PASS
19. MCP tool execution & input validation (`search_menu`, `get_order_status`, `get_recipe`) — PASS
20. MCP role-based access restriction (`customer` denied sales/inventory) — PASS
21. OpenClaw read-only assistance & human-approval gate on price edit — PASS
22. n8n HMAC-SHA256 webhook signature verification & invalid-URL error handling — PASS
