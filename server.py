"""BrewSync AI — Minimal Cafe Ordering & Management Server.

Uses Python's standard library (http.server + sqlite3) so the project has
zero external dependencies and is straightforward to run and explain.
"""

from __future__ import annotations

import json
import mimetypes
import os
import sqlite3
import threading
import urllib.request
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import rag_engine

ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT_DIR / "public"
DB_PATH = ROOT_DIR / "data" / "brewsync.db"

INITIAL_MENU = [
    {
        "slug": "cranberry-cold-brew",
        "name": "Cranberry Cold Brew",
        "price": 169,
        "note": "18-hour slow-steeped arabica over tart cranberry reduction.",
        "prep_minutes": 3,
        "image": "/images/cranberry-cold-brew.jpg",
        "available": 1,
    },
    {
        "slug": "hazelnut-latte",
        "name": "Hazelnut Latte",
        "price": 159,
        "note": "Double espresso swirled with chilled milk and roasted hazelnut.",
        "prep_minutes": 4,
        "image": "/images/hazelnut-latte.jpg",
        "available": 1,
    },
    {
        "slug": "iced-latte",
        "name": "Iced Latte",
        "price": 139,
        "note": "Smooth double shot poured over crystal ice and velvety cold milk.",
        "prep_minutes": 3,
        "image": "/images/iced-latte.jpg",
        "available": 1,
    },
    {
        "slug": "vietnamese-iced-latte",
        "name": "Vietnamese Iced Latte",
        "price": 159,
        "note": "Bold dark-roast brew layered with rich sweetened condensed milk.",
        "prep_minutes": 4,
        "image": "/images/vietnamese-iced-latte.jpg",
        "available": 1,
    },
    {
        "slug": "cookie-frappe",
        "name": "Cookie Frappe",
        "price": 179,
        "note": "Blended espresso cream topped with crushed cocoa cookies & drizzle.",
        "prep_minutes": 5,
        "image": "/images/cookie-frappe.jpg",
        "available": 1,
    },
    {
        "slug": "iced-americano",
        "name": "Iced Americano",
        "price": 129,
        "note": "Crisp double espresso pulled fresh over chilled water and ice.",
        "prep_minutes": 2,
        "image": "/images/iced-americano.jpg",
        "available": 1,
    },
]

VALID_STATUSES = ("Pending", "Preparing", "Ready", "Completed")


def notify_n8n_webhook(event_name: str, data: dict[str, Any]) -> None:
    """Optionally forward café events to an n8n webhook if configured."""
    webhook_url = os.environ.get("BREWSYNC_N8N_WEBHOOK_URL", "").strip()
    if not webhook_url:
        return

    def _post() -> None:
        try:
            req = urllib.request.Request(
                webhook_url,
                data=json.dumps({"event": event_name, "data": data}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=2):
                pass
        except Exception:
            pass

    threading.Thread(target=_post, daemon=True).start()


def get_db() -> sqlite3.Connection:
    """Open a SQLite connection with dictionary-style row access."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Create tables and seed the six initial menu items if empty."""
    with get_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS menu_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                price INTEGER NOT NULL,
                note TEXT NOT NULL,
                prep_minutes INTEGER NOT NULL DEFAULT 3,
                image TEXT NOT NULL,
                available INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                token TEXT UNIQUE NOT NULL,
                customer_name TEXT NOT NULL,
                service_type TEXT NOT NULL,
                items_json TEXT NOT NULL,
                total_amount INTEGER NOT NULL,
                estimated_minutes INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'Pending',
                created_at TEXT NOT NULL,
                order_date TEXT NOT NULL DEFAULT '',
                additional_amount INTEGER NOT NULL DEFAULT 0,
                additional_note TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS daily_adjustments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                amount INTEGER NOT NULL,
                note TEXT NOT NULL,
                entry_type TEXT NOT NULL DEFAULT 'addition',
                adjustment_date TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS daily_closings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                closing_date TEXT NOT NULL,
                closed_at TEXT NOT NULL,
                gross_sales INTEGER NOT NULL,
                purchases_total INTEGER NOT NULL,
                net_sales INTEGER NOT NULL,
                bill_json TEXT NOT NULL
            );
            """
        )

        # Safely migrate existing tables if created before new columns
        adj_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(daily_adjustments)").fetchall()
        }
        if "entry_type" not in adj_cols:
            conn.execute(
                "ALTER TABLE daily_adjustments ADD COLUMN entry_type TEXT NOT NULL DEFAULT 'addition'"
            )

        existing_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(orders)").fetchall()
        }
        if "order_date" not in existing_cols:
            conn.execute("ALTER TABLE orders ADD COLUMN order_date TEXT NOT NULL DEFAULT ''")
        if "additional_amount" not in existing_cols:
            conn.execute(
                "ALTER TABLE orders ADD COLUMN additional_amount INTEGER NOT NULL DEFAULT 0"
            )
        if "additional_note" not in existing_cols:
            conn.execute(
                "ALTER TABLE orders ADD COLUMN additional_note TEXT NOT NULL DEFAULT ''"
            )

        today_iso = datetime.now().strftime("%Y-%m-%d")
        conn.execute(
            "UPDATE orders SET order_date = ? WHERE order_date = '' OR order_date IS NULL",
            (today_iso,),
        )

        existing = conn.execute("SELECT COUNT(*) FROM menu_items").fetchone()[0]
        if existing == 0:
            conn.executemany(
                """
                INSERT INTO menu_items (slug, name, price, note, prep_minutes, image, available)
                VALUES (:slug, :name, :price, :note, :prep_minutes, :image, :available)
                """,
                INITIAL_MENU,
            )


def compute_daily_sales(conn: sqlite3.Connection) -> dict[str, Any]:
    """Aggregate today's menu sales, additions, subtracted purchases, and net total."""
    now = datetime.now()
    today_iso = now.strftime("%Y-%m-%d")
    date_label = now.strftime("%d %b %Y")

    orders = conn.execute(
        "SELECT * FROM orders WHERE order_date = ? ORDER BY id DESC", (today_iso,)
    ).fetchall()
    adjustments_rows = conn.execute(
        "SELECT * FROM daily_adjustments WHERE adjustment_date = ? ORDER BY id DESC",
        (today_iso,),
    ).fetchall()
    last_closing_row = conn.execute(
        "SELECT closed_at, net_sales FROM daily_closings WHERE closing_date = ? ORDER BY id DESC LIMIT 1",
        (today_iso,),
    ).fetchone()

    menu_sales = 0
    order_additional_sales = 0
    cups_sold = 0
    breakdown: dict[str, dict[str, Any]] = {}
    order_extras: list[dict[str, Any]] = []

    for row in orders:
        items = json.loads(row["items_json"])
        for item in items:
            name = item["name"]
            qty = int(item["qty"])
            subtotal = int(item["subtotal"])
            menu_sales += subtotal
            cups_sold += qty
            if name not in breakdown:
                breakdown[name] = {"name": name, "qty": 0, "revenue": 0}
            breakdown[name]["qty"] += qty
            breakdown[name]["revenue"] += subtotal
        extra_amt = int(row["additional_amount"] or 0)
        if extra_amt > 0:
            order_additional_sales += extra_amt
            order_extras.append(
                {
                    "token": row["token"],
                    "customer_name": row["customer_name"],
                    "amount": extra_amt,
                    "note": row["additional_note"] or "Order Extra",
                }
            )

    all_entries = [dict(r) for r in adjustments_rows]
    additions = [e for e in all_entries if e.get("entry_type", "addition") == "addition"]
    purchases = [e for e in all_entries if e.get("entry_type") == "purchase"]

    standalone_additional_sales = sum(int(a["amount"]) for a in additions)
    additional_total = order_additional_sales + standalone_additional_sales
    gross_daily_sales = menu_sales + additional_total
    purchases_total = sum(int(p["amount"]) for p in purchases)
    net_daily_sales = gross_daily_sales - purchases_total

    sorted_items = sorted(breakdown.values(), key=lambda x: (-x["qty"], -x["revenue"]))

    return {
        "date": today_iso,
        "date_label": date_label,
        "order_count": len(orders),
        "cups_sold": cups_sold,
        "menu_sales": menu_sales,
        "order_additional_sales": order_additional_sales,
        "standalone_additional_sales": standalone_additional_sales,
        "additional_total": additional_total,
        "gross_daily_sales": gross_daily_sales,
        "purchases_total": purchases_total,
        "net_daily_sales": net_daily_sales,
        "total_daily_sales": net_daily_sales,
        "item_breakdown": sorted_items,
        "order_extras": order_extras,
        "additions": additions,
        "purchases": purchases,
        "adjustments": additions,
        "last_closing": dict(last_closing_row) if last_closing_row else None,
    }


def compute_staff_insights(conn: sqlite3.Connection) -> dict[str, Any]:
    """Compute lightweight demand & queue metrics from order history."""
    orders = conn.execute("SELECT * FROM orders ORDER BY id DESC").fetchall()
    additions_sum = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) FROM daily_adjustments WHERE entry_type = 'addition'"
    ).fetchone()[0]
    purchases_sum = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) FROM daily_adjustments WHERE entry_type = 'purchase'"
    ).fetchone()[0]
    counts_by_status = {status: 0 for status in VALID_STATUSES}
    drink_counts: dict[str, int] = {}
    total_revenue = int(additions_sum or 0) - int(purchases_sum or 0)

    for row in orders:
        status = row["status"]
        if status in counts_by_status:
            counts_by_status[status] += 1
        total_revenue += row["total_amount"]
        for item in json.loads(row["items_json"]):
            name = item["name"]
            drink_counts[name] = drink_counts.get(name, 0) + item["qty"]

    top_drink = max(drink_counts, key=drink_counts.get) if drink_counts else "Cranberry Cold Brew"
    top_qty = drink_counts.get(top_drink, 0)
    active_queue = counts_by_status["Pending"] + counts_by_status["Preparing"]

    if top_qty > 0:
        recommendation = (
            f"{top_drink} leads demand ({top_qty} cup{'s' if top_qty != 1 else ''} ordered). "
            f"Keep cold-brew / espresso prep ready for {active_queue} active ticket(s)."
        )
    else:
        recommendation = "No orders yet today. Cranberry Cold Brew & Hazelnut Latte are featured highlights."

    return {
        "counts": counts_by_status,
        "active_queue": active_queue,
        "total_revenue": total_revenue,
        "top_drink": top_drink,
        "recommendation": recommendation,
    }


class BrewSyncHandler(BaseHTTPRequestHandler):
    """HTTP request handler serving customer/staff views and JSON APIs."""

    server_version = "BrewSyncHTTP/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        """Keep server logs concise."""
        return

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, file_path: Path) -> None:
        if not file_path.exists() or not file_path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not Found")
            return
        mime, _ = mimetypes.guess_type(str(file_path))
        data = file_path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/":
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/customer")
            self.end_headers()
            return

        if path in ("/customer", "/customer/"):
            self._send_file(ROOT_DIR / "customer" / "index.html")
            return

        if path in ("/staff", "/staff/"):
            self._send_file(ROOT_DIR / "staff" / "index.html")
            return

        if path == "/api/menu":
            with get_db() as conn:
                rows = conn.execute("SELECT * FROM menu_items ORDER BY id ASC").fetchall()
                self._send_json(HTTPStatus.OK, {"items": [dict(r) for r in rows]})
            return

        if path == "/api/orders":
            with get_db() as conn:
                rows = conn.execute("SELECT * FROM orders ORDER BY id DESC LIMIT 50").fetchall()
                orders = []
                for row in rows:
                    item = dict(row)
                    item["items"] = json.loads(item.pop("items_json"))
                    orders.append(item)
                insights = compute_staff_insights(conn)
                daily_sales = compute_daily_sales(conn)
                self._send_json(
                    HTTPStatus.OK,
                    {"orders": orders, "insights": insights, "daily_sales": daily_sales},
                )
            return

        if path.startswith("/api/orders/"):
            token = path.rsplit("/", 1)[-1].strip()
            with get_db() as conn:
                row = conn.execute("SELECT * FROM orders WHERE token = ?", (token,)).fetchone()
                if not row:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Order not found"})
                    return
                order = dict(row)
                order["items"] = json.loads(order.pop("items_json"))
                self._send_json(HTTPStatus.OK, {"order": order})
            return

        # Static assets under /public
        rel = path.lstrip("/")
        candidate = (PUBLIC_DIR / rel).resolve()
        if str(candidate).startswith(str(PUBLIC_DIR.resolve())) and candidate.exists():
            self._send_file(candidate)
            return

        # Also check customer/ and staff/ relative static files (styles.css, app.js)
        for base in (ROOT_DIR / "customer", ROOT_DIR / "staff"):
            sub_path = path.removeprefix(f"/{base.name}/").lstrip("/")
            if path.startswith(f"/{base.name}/"):
                target = (base / sub_path).resolve()
                if str(target).startswith(str(base.resolve())) and target.exists():
                    self._send_file(target)
                    return

        self.send_error(HTTPStatus.NOT_FOUND, "Not Found")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)

        if parsed.path == "/api/daily-adjustments":
            try:
                payload = self._read_json_body()
            except json.JSONDecodeError:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
                return

            try:
                amount = int(payload.get("amount", 0))
            except (TypeError, ValueError):
                amount = 0
            entry_type = str(payload.get("entry_type", "addition")).strip().lower()
            if entry_type not in ("addition", "purchase"):
                entry_type = "addition"
            default_note = "Supply Purchase" if entry_type == "purchase" else "Additional Counter Sale"
            note = str(payload.get("note", "")).strip() or default_note

            if amount <= 0:
                self._send_json(
                    HTTPStatus.BAD_REQUEST, {"error": "Amount must be greater than ₹0."}
                )
                return

            now = datetime.now()
            with get_db() as conn:
                conn.execute(
                    """
                    INSERT INTO daily_adjustments (amount, note, entry_type, adjustment_date, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        amount,
                        note[:60],
                        entry_type,
                        now.strftime("%Y-%m-%d"),
                        now.strftime("%I:%M %p"),
                    ),
                )
                self._send_json(
                    HTTPStatus.CREATED,
                    {
                        "daily_sales": compute_daily_sales(conn),
                        "insights": compute_staff_insights(conn),
                    },
                )
            return

        if parsed.path == "/api/menu":
            try:
                payload = self._read_json_body()
            except json.JSONDecodeError:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
                return

            name = str(payload.get("name", "")).strip()
            try:
                price = int(payload.get("price", 0))
            except (TypeError, ValueError):
                price = 0
            try:
                prep_minutes = max(1, min(30, int(payload.get("prep_minutes", 4))))
            except (TypeError, ValueError):
                prep_minutes = 4
            note = str(payload.get("note", "")).strip() or "Freshly crafted café signature beverage."
            image = str(payload.get("image", "")).strip() or "/images/iced-latte.jpg"

            if not name or price <= 0:
                self._send_json(
                    HTTPStatus.BAD_REQUEST, {"error": "Item name and valid price are required."}
                )
                return

            base_slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in name).strip("-")
            base_slug = "-".join(part for part in base_slug.split("-") if part) or "menu-item"

            with get_db() as conn:
                slug = base_slug
                suffix = 2
                while conn.execute("SELECT 1 FROM menu_items WHERE slug = ?", (slug,)).fetchone():
                    slug = f"{base_slug}-{suffix}"
                    suffix += 1

                cur = conn.execute(
                    """
                    INSERT INTO menu_items (slug, name, price, note, prep_minutes, image, available)
                    VALUES (?, ?, ?, ?, ?, ?, 1)
                    """,
                    (slug, name[:50], price, note[:140], prep_minutes, image),
                )
                row = conn.execute("SELECT * FROM menu_items WHERE id = ?", (cur.lastrowid,)).fetchone()
                self._send_json(HTTPStatus.CREATED, {"item": dict(row)})
            return

        if parsed.path == "/api/rag/ask":
            try:
                payload = self._read_json_body()
            except json.JSONDecodeError:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
                return

            query = str(payload.get("query", "")).strip()
            if not query:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Query text is required."})
                return

            with get_db() as conn:
                daily = compute_daily_sales(conn)
                menu_rows = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM menu_items ORDER BY id ASC").fetchall()
                ]
                result = rag_engine.answer_query(query, daily_sales=daily, menu_items=menu_rows)
                self._send_json(HTTPStatus.OK, result)
            return

        if parsed.path == "/api/daily-closings":
            now = datetime.now()
            with get_db() as conn:
                daily = compute_daily_sales(conn)
                bill = {
                    "bill_no": f"CLS-{now.strftime('%Y%m%d-%H%M')}",
                    "cafe": "All That's Coffee × BrewSync AI",
                    "location": "Civil Lines, Nagpur",
                    "date_label": daily["date_label"],
                    "closed_at": now.strftime("%I:%M %p"),
                    "daily_sales": daily,
                }
                conn.execute(
                    """
                    INSERT INTO daily_closings (
                        closing_date, closed_at, gross_sales, purchases_total, net_sales, bill_json
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        daily["date"],
                        bill["closed_at"],
                        daily["gross_daily_sales"],
                        daily["purchases_total"],
                        daily["net_daily_sales"],
                        json.dumps(bill),
                    ),
                )
                notify_n8n_webhook("daily.closed", bill)
                self._send_json(HTTPStatus.CREATED, {"bill": bill, "daily_sales": compute_daily_sales(conn)})
            return

        if parsed.path != "/api/orders":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})
            return

        try:
            payload = self._read_json_body()
        except json.JSONDecodeError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            return

        customer_name = str(payload.get("customer_name", "")).strip()
        service_type = str(payload.get("service_type", "Counter Pickup")).strip()
        requested_items = payload.get("items", [])

        if not customer_name or not isinstance(requested_items, list) or len(requested_items) == 0:
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"error": "Customer name and at least one menu item are required."},
            )
            return

        with get_db() as conn:
            menu_rows = conn.execute("SELECT * FROM menu_items").fetchall()
            menu_by_id = {row["id"]: dict(row) for row in menu_rows}

            line_items = []
            total_amount = 0
            total_prep = 0

            for entry in requested_items:
                item_id = int(entry.get("id", 0))
                qty = int(entry.get("qty", 0))
                if qty <= 0 or item_id not in menu_by_id:
                    continue
                menu_item = menu_by_id[item_id]
                if not menu_item["available"]:
                    continue
                subtotal = menu_item["price"] * qty
                total_amount += subtotal
                total_prep = max(total_prep, menu_item["prep_minutes"]) + (qty - 1)
                line_items.append(
                    {
                        "id": menu_item["id"],
                        "name": menu_item["name"],
                        "price": menu_item["price"],
                        "qty": qty,
                        "subtotal": subtotal,
                    }
                )

            if not line_items:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "No valid available items selected."})
                return

            next_seq = conn.execute("SELECT COALESCE(MAX(id), 100) + 1 FROM orders").fetchone()[0]
            token = f"BS-{100 + next_seq}"
            now = datetime.now()
            created_at = now.strftime("%I:%M %p")
            order_date = now.strftime("%Y-%m-%d")
            estimated_minutes = min(max(total_prep, 3), 15)

            conn.execute(
                """
                INSERT INTO orders (
                    token, customer_name, service_type, items_json,
                    total_amount, estimated_minutes, status, created_at,
                    order_date, additional_amount, additional_note
                ) VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?, 0, '')
                """,
                (
                    token,
                    customer_name,
                    service_type,
                    json.dumps(line_items),
                    total_amount,
                    estimated_minutes,
                    created_at,
                    order_date,
                ),
            )

            created = dict(
                conn.execute("SELECT * FROM orders WHERE token = ?", (token,)).fetchone()
            )
            created["items"] = json.loads(created.pop("items_json"))
            notify_n8n_webhook("order.created", created)
            self._send_json(HTTPStatus.CREATED, {"order": created})

    def do_PATCH(self) -> None:
        parsed = urlparse(self.path)
        try:
            payload = self._read_json_body()
        except json.JSONDecodeError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            return

        if parsed.path.startswith("/api/orders/"):
            token = parsed.path.rsplit("/", 1)[-1].strip()
            with get_db() as conn:
                existing = conn.execute("SELECT * FROM orders WHERE token = ?", (token,)).fetchone()
                if not existing:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Order not found"})
                    return

                new_status = existing["status"]
                if "status" in payload:
                    candidate_status = str(payload.get("status", "")).strip()
                    if candidate_status not in VALID_STATUSES:
                        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid status value"})
                        return
                    new_status = candidate_status

                additional_amount = int(existing["additional_amount"] or 0)
                additional_note = existing["additional_note"] or ""

                if "add_amount" in payload:
                    try:
                        delta = int(payload.get("add_amount", 0))
                    except (TypeError, ValueError):
                        delta = 0
                    if delta <= 0:
                        self._send_json(
                            HTTPStatus.BAD_REQUEST, {"error": "Additional amount must be > 0"}
                        )
                        return
                    additional_amount += delta
                    note_piece = str(payload.get("additional_note", "")).strip() or "Extra"
                    additional_note = (
                        f"{additional_note}, {note_piece}".strip(", ")
                        if additional_note
                        else note_piece
                    )
                elif "additional_amount" in payload:
                    additional_amount = max(0, int(payload.get("additional_amount", 0)))
                    additional_note = str(payload.get("additional_note", "")).strip()

                items = json.loads(existing["items_json"])
                menu_subtotal = sum(int(i["subtotal"]) for i in items)
                total_amount = menu_subtotal + additional_amount

                conn.execute(
                    """
                    UPDATE orders
                    SET status = ?, additional_amount = ?, additional_note = ?, total_amount = ?
                    WHERE token = ?
                    """,
                    (new_status, additional_amount, additional_note[:80], total_amount, token),
                )
                row = dict(conn.execute("SELECT * FROM orders WHERE token = ?", (token,)).fetchone())
                row["items"] = json.loads(row.pop("items_json"))
                self._send_json(HTTPStatus.OK, {"order": row})
            return

        if parsed.path.startswith("/api/menu/"):
            item_id = int(parsed.path.rsplit("/", 1)[-1].strip())
            price = payload.get("price")
            available = payload.get("available")
            with get_db() as conn:
                if price is not None:
                    conn.execute(
                        "UPDATE menu_items SET price = ? WHERE id = ?", (int(price), item_id)
                    )
                if available is not None:
                    conn.execute(
                        "UPDATE menu_items SET available = ? WHERE id = ?",
                        (1 if available else 0, item_id),
                    )
                row = conn.execute("SELECT * FROM menu_items WHERE id = ?", (item_id,)).fetchone()
                if not row:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Menu item not found"})
                    return
                self._send_json(HTTPStatus.OK, {"item": dict(row)})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/daily-adjustments/"):
            try:
                entry_id = int(parsed.path.rsplit("/", 1)[-1].strip())
            except ValueError:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid entry id"})
                return
            with get_db() as conn:
                conn.execute("DELETE FROM daily_adjustments WHERE id = ?", (entry_id,))
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "daily_sales": compute_daily_sales(conn),
                        "insights": compute_staff_insights(conn),
                    },
                )
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})


def run_server(port: int = 8000) -> None:
    """Initialize SQLite and serve HTTP requests."""
    init_db()
    server = ThreadingHTTPServer(("127.0.0.1", port), BrewSyncHandler)
    print(f"BrewSync AI running at http://127.0.0.1:{port}/customer")
    server.serve_forever()


if __name__ == "__main__":
    run_server()
