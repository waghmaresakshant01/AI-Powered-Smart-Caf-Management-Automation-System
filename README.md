# BrewSync AI — All That's Coffee, Nagpur

Individual **JDCOEM B.Tech Data Science End-to-End Technology Project (Activity 1)**: a full-stack café ordering and management platform built with **Node.js, Express.js, MongoDB (Mongoose), Socket.IO**, and practical **RAG, OpenClaw, MCP, and n8n** AI integrations.

## 6 Functional Modules
1. **Customer Ordering & Live Tracking (`/customer`)** — Minimal All That's Coffee storefront, menu search, cart & quantity controls, special instructions, UPI/Cash preference, duplicate-order protection, unique `#BS-xxx` tokens, and real-time Socket.IO tracking.
2. **Staff Console (`/staff`)** — JWT-authenticated dashboard for confirming orders, sending to kitchen, recording Cash/UPI payments, adding extra charges, managing daily sales & subtracted purchases, and generating a printable Day Closing Bill.
3. **Kitchen Barista Display (`/kitchen`)** — Real-time Socket.IO queue for baristas (`SENT_TO_KITCHEN → ACCEPTED → PREPARING → READY`) with special instructions and inline approved recipe view.
4. **Menu & Recipe Management (`/staff`)** — Publish new drinks, edit prices, toggle availability, and inspect verified recipes (`GET /api/recipes/:id`, with explicit error if unconfigured).
5. **Inventory Management (`/staff`, `/kitchen`)** — Live stock tracking (`Inventory`), automatic ingredient deduction when orders enter `PREPARING`, and threshold-based low-stock alerts.
6. **AI Assistant & Automation (`RAG`, `OpenClaw`, `MCP`, `n8n`)** — TF-IDF grounded RAG assistant, human-approval-gated OpenClaw agent, 6-tool RBAC MCP server, and HMAC-signed n8n webhook workflows.

## Prerequisites & Local Setup
1. **Node.js** (v18+) and **MongoDB** (`mongod` running at `127.0.0.1:27017` or a MongoDB Atlas URI).
2. Configure environment variables:
   ```bash
   cp .env.example .env
   ```
3. Install dependencies & seed MongoDB:
   ```bash
   npm install
   npm run seed
   ```
4. Start the full-stack server:
   ```bash
   npm start
   ```
5. Open in your browser:
   - Customer Website: `http://127.0.0.1:8000/customer`
   - Staff Console: `http://127.0.0.1:8000/staff` (`staff@brewsync.local` / `staff123` or `admin@brewsync.local` / `admin123`)
   - Kitchen Display: `http://127.0.0.1:8000/kitchen` (`kitchen@brewsync.local` / `kitchen123`)

## Automated Tests (22 End-to-End Cases)
```bash
npm test
```

## Project Documentation
- [Project Requirements](docs/PROJECT_REQUIREMENTS.md)
- [Development Roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Technical Documentation](docs/TECHNICAL_DOCUMENTATION.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Testing Guide & Results](docs/TESTING.md)
- [AI Setup Guide](docs/AI_SETUP_GUIDE.md)
- [Mandatory AI Usage Log](docs/AI_USAGE_LOG.md)
