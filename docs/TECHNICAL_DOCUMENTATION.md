# BrewSync AI — Technical Documentation

## 1. Architecture Overview
- **Frontend (`/customer`, `/staff`, `/kitchen`):** Responsive HTML5, CSS3, and modular vanilla JavaScript connected via REST `fetch` and Socket.IO (`/socket.io/socket.io.js`).
- **Backend (`src/server.js`):** Node.js + Express.js with `helmet`, `cors`, `bcryptjs`, `jsonwebtoken`, and Socket.IO (`createHttpAndSocketServer()`).
- **Database (`MongoDB` via `Mongoose`):**
  - `User`: `name`, `email`, `passwordHash`, `role` (`admin`, `staff`, `kitchen`, `customer`).
  - `MenuItem`: `legacyId`, `slug`, `name`, `price`, `note`, `prepMinutes`, `image`, `available`.
  - `Order`: `token`, `customerName`, `serviceType`, `specialInstructions`, `clientRequestId`, `items`, `menuSubtotal`, `additionalAmount`, `totalAmount`, `status`, `paymentMethod`, `paymentStatus`, `inventoryDeducted`, `orderDate`.
  - `Recipe`: `menuItem`, `legacyMenuId`, `slug`, `name`, `ingredients[]`, `steps[]`, `prepMinutes`.
  - `Inventory`: `sku`, `name`, `category`, `quantity`, `unit`, `lowStockThreshold`, virtual `isLowStock`.
  - `Payment`: `order`, `token`, `amount`, `method`, `status`, `recordedBy`, `paidAt`.
  - `DailyAdjustment` & `DailyClosing`: Daily `+` additions, `−` subtracted purchases, and closing bill snapshots.

## 2. Order State Machine (`src/services/cafeService.js`)
- `PLACED` → `CONFIRMED` | `CANCELLED` (Staff/Admin)
- `CONFIRMED` → `SENT_TO_KITCHEN` | `CANCELLED` (Staff/Admin)
- `SENT_TO_KITCHEN` → `ACCEPTED` | `CANCELLED` (`ACCEPTED` by Kitchen/Admin)
- `ACCEPTED` → `PREPARING` | `CANCELLED` (`PREPARING` by Kitchen/Admin; deducts `Recipe` ingredients once)
- `PREPARING` → `READY` (Kitchen/Admin; dispatches `order.ready` n8n webhook)
- `READY` → `COMPLETED` (Staff/Admin; marks `Payment` as `Paid`)
