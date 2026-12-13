# Mandatory AI Usage Log — BrewSync AI

**Student Project:** BrewSync AI (JDCOEM End-to-End Technology Project)  
**Domain:** Café Ordering & Management Web Application  

| Date | AI Tool Used | Purpose / Prompt Summary | Generated / Assisted Output | Human Review & Verification |
|---|---|---|---|---|
| 2026-12-13 | Antigravity AI Assistant | Initialized project structure, SQLite schema, `/customer` UI, and `/staff` console using All That's Coffee palette. | `server.py`, `customer/*`, `staff/*` | Verified palette hex codes, routes, and SQLite menu seeding locally. |
| 2026-12-13 | Nano Banana (`image-generator`) | Generated 7 custom studio visuals (hero cold brew cup + 6 menu drinks) matched to `#F4EBDD` Warm Cream backdrop. | `public/images/*.jpg` (7 files) | Inspected rendered images visually and confirmed consistent warm cream backgrounds. |
| 2026-12-13 | Antigravity AI Assistant | Redesigned `/customer` hero with HARRY BREW-inspired floating coffee beans, two-tone wordmark, and glass pill navbar. | Updated `customer/index.html`, `customer/styles.css`, `customer/app.js` | Checked responsiveness across desktop/mobile widths and smooth animations. |
| 2026-12-14 | Antigravity AI Assistant | Added Daily Sales Detail, `+` additional amounts, `−` subtracted purchases ledger, Add New Menu Item, and Closing Bill receipt modal; fixed modal `[hidden]` CSS bug. | Updated `server.py`, `staff/*` | Tested live orders, purchase subtraction math, and modal close behavior (`✕`, `Close`, `Esc`). |
| 2026-12-14 | Antigravity AI Assistant | Built TF-IDF RAG assistant, MCP JSON-RPC stdio server, n8n workflow JSON, 13 `unittest` cases, and technical documentation. | `rag_engine.py`, `mcp_server.py`, `integrations/*`, `tests/test_brewsync.py`, `docs/*` | Executed `python3 -m unittest discover -s tests -v` and verified all 13 tests pass. |
