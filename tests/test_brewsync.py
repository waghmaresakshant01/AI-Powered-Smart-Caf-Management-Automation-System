"""Automated test suite for BrewSync AI (13 end-to-end functional test cases).

Exercises BrewSyncHandler HTTP methods, SQLite persistence, RAG engine, and MCP
server against an isolated temporary SQLite database with zero socket/network setup.
Execute with: python3 -m unittest discover -s tests -v
"""

from __future__ import annotations

import io
import json
import tempfile
import unittest
from pathlib import Path

import mcp_server
import server


class InMemoryHandler(server.BrewSyncHandler):
    """Lightweight harness to invoke BrewSyncHandler HTTP methods in-memory."""

    def __init__(self, method: str, path: str, body: dict | None = None) -> None:
        raw = json.dumps(body).encode("utf-8") if body is not None else b""
        self.path = path
        self.command = method
        self.request_version = "HTTP/1.1"
        self.requestline = f"{method} {path} HTTP/1.1"
        self.client_address = ("127.0.0.1", 0)
        self.headers = {"Content-Length": str(len(raw))}
        self.rfile = io.BytesIO(raw)
        self.wfile = io.BytesIO()
        self.status_code = 0

    def send_response(self, code: int, message: str | None = None) -> None:
        self.status_code = int(code)

    def send_header(self, keyword: str, value: str) -> None:
        return

    def end_headers(self) -> None:
        return


class BrewSyncTestCase(unittest.TestCase):
    """End-to-end API, SQLite, RAG, and MCP tests."""

    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.orig_db_path = server.DB_PATH
        server.DB_PATH = Path(self.tmp_dir.name) / "test_brewsync.db"
        server.init_db()

    def tearDown(self) -> None:
        server.DB_PATH = self.orig_db_path
        self.tmp_dir.cleanup()

    def request_json(
        self, method: str, path: str, body: dict | None = None
    ) -> tuple[int, dict]:
        handler = InMemoryHandler(method, path, body)
        getattr(handler, f"do_{method}")()
        payload = json.loads(handler.wfile.getvalue().decode("utf-8"))
        return handler.status_code, payload

    def test_01_init_db_seeds_six_menu_items_idempotently(self) -> None:
        server.init_db()  # Calling twice should not duplicate rows
        with server.get_db() as conn:
            count = conn.execute("SELECT COUNT(*) FROM menu_items").fetchone()[0]
        self.assertEqual(count, 6)

    def test_02_get_menu_returns_seeded_drinks(self) -> None:
        status, data = self.request_json("GET", "/api/menu")
        self.assertEqual(status, 200)
        self.assertEqual(len(data["items"]), 6)
        self.assertEqual(data["items"][0]["name"], "Cranberry Cold Brew")

    def test_03_post_menu_adds_new_item_with_unique_slug(self) -> None:
        status1, data1 = self.request_json(
            "POST",
            "/api/menu",
            {"name": "Matcha Iced Latte", "price": 189, "prep_minutes": 4},
        )
        status2, data2 = self.request_json(
            "POST",
            "/api/menu",
            {"name": "Matcha Iced Latte", "price": 199, "prep_minutes": 4},
        )
        self.assertEqual(status1, 201)
        self.assertEqual(status2, 201)
        self.assertEqual(data1["item"]["slug"], "matcha-iced-latte")
        self.assertEqual(data2["item"]["slug"], "matcha-iced-latte-2")

    def test_04_patch_menu_updates_price_and_availability(self) -> None:
        status, data = self.request_json(
            "PATCH", "/api/menu/1", {"price": 175, "available": False}
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["item"]["price"], 175)
        self.assertEqual(data["item"]["available"], 0)

    def test_05_post_order_rejects_empty_or_invalid_payload(self) -> None:
        status, data = self.request_json(
            "POST", "/api/orders", {"customer_name": "", "items": []}
        )
        self.assertEqual(status, 400)
        self.assertIn("error", data)

    def test_06_post_order_computes_total_and_skips_sold_out_items(self) -> None:
        self.request_json("PATCH", "/api/menu/1", {"available": False})
        status, data = self.request_json(
            "POST",
            "/api/orders",
            {
                "customer_name": "Aarav",
                "service_type": "Table 2",
                "items": [{"id": 1, "qty": 1}, {"id": 2, "qty": 2}],
            },
        )
        self.assertEqual(status, 201)
        order = data["order"]
        self.assertEqual(len(order["items"]), 1)
        self.assertEqual(order["items"][0]["name"], "Hazelnut Latte")
        self.assertEqual(order["total_amount"], 318)

    def test_07_get_order_by_token_and_404_for_missing(self) -> None:
        _, created = self.request_json(
            "POST",
            "/api/orders",
            {"customer_name": "Riya", "items": [{"id": 3, "qty": 1}]},
        )
        token = created["order"]["token"]
        status_ok, data_ok = self.request_json("GET", f"/api/orders/{token}")
        status_miss, _ = self.request_json("GET", "/api/orders/BS-9999")
        self.assertEqual(status_ok, 200)
        self.assertEqual(data_ok["order"]["customer_name"], "Riya")
        self.assertEqual(status_miss, 404)

    def test_08_patch_order_status_transitions_and_rejects_invalid(self) -> None:
        _, created = self.request_json(
            "POST",
            "/api/orders",
            {"customer_name": "Kabir", "items": [{"id": 3, "qty": 1}]},
        )
        token = created["order"]["token"]
        status_bad, _ = self.request_json(
            "PATCH", f"/api/orders/{token}", {"status": "Cancelled"}
        )
        self.assertEqual(status_bad, 400)

        status_ok, data_ok = self.request_json(
            "PATCH", f"/api/orders/{token}", {"status": "Ready"}
        )
        self.assertEqual(status_ok, 200)
        self.assertEqual(data_ok["order"]["status"], "Ready")

    def test_09_patch_order_adds_extra_amount_and_updates_total(self) -> None:
        _, created = self.request_json(
            "POST",
            "/api/orders",
            {"customer_name": "Meera", "items": [{"id": 3, "qty": 1}]},
        )
        token = created["order"]["token"]
        status, data = self.request_json(
            "PATCH",
            f"/api/orders/{token}",
            {"add_amount": 30, "additional_note": "Oat milk"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["order"]["additional_amount"], 30)
        self.assertEqual(data["order"]["total_amount"], 169)

    def test_10_daily_adjustments_add_and_subtract_purchases(self) -> None:
        self.request_json(
            "POST",
            "/api/orders",
            {"customer_name": "Dev", "items": [{"id": 1, "qty": 2}]},
        )
        self.request_json(
            "POST",
            "/api/daily-adjustments",
            {"entry_type": "addition", "amount": 50, "note": "Cookie add-on"},
        )
        status, data = self.request_json(
            "POST",
            "/api/daily-adjustments",
            {"entry_type": "purchase", "amount": 120, "note": "Fresh milk & ice"},
        )
        self.assertEqual(status, 201)
        daily = data["daily_sales"]
        self.assertEqual(daily["gross_daily_sales"], 388)
        self.assertEqual(daily["purchases_total"], 120)
        self.assertEqual(daily["net_daily_sales"], 268)

    def test_11_delete_daily_adjustment_recalculates_net_sales(self) -> None:
        _, created = self.request_json(
            "POST",
            "/api/daily-adjustments",
            {"entry_type": "purchase", "amount": 90, "note": "Ice cubes"},
        )
        entry_id = created["daily_sales"]["purchases"][0]["id"]
        status, data = self.request_json("DELETE", f"/api/daily-adjustments/{entry_id}")
        self.assertEqual(status, 200)
        self.assertEqual(data["daily_sales"]["purchases_total"], 0)

    def test_12_daily_closing_generates_and_persists_bill(self) -> None:
        self.request_json(
            "POST",
            "/api/orders",
            {"customer_name": "Neha", "items": [{"id": 6, "qty": 1}]},
        )
        self.request_json(
            "POST",
            "/api/daily-adjustments",
            {"entry_type": "purchase", "amount": 29, "note": "Paper cups"},
        )
        status, data = self.request_json("POST", "/api/daily-closings")
        self.assertEqual(status, 201)
        bill = data["bill"]
        self.assertTrue(bill["bill_no"].startswith("CLS-"))
        self.assertEqual(bill["daily_sales"]["net_daily_sales"], 100)

    def test_13_rag_assistant_and_mcp_server_tools(self) -> None:
        self.request_json(
            "POST",
            "/api/orders",
            {"customer_name": "Sam", "items": [{"id": 1, "qty": 1}]},
        )
        status, rag_data = self.request_json(
            "POST",
            "/api/rag/ask",
            {"query": "What is Cranberry Cold Brew price and today's net sales?"},
        )
        self.assertEqual(status, 200)
        self.assertIn("Cranberry Cold Brew", rag_data["answer"])
        self.assertIn("Net Rs.169", rag_data["answer"])

        list_resp = mcp_server.handle_rpc_request(
            {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        )
        tool_names = [t["name"] for t in list_resp["result"]["tools"]]
        self.assertIn("get_daily_sales", tool_names)

        call_resp = mcp_server.handle_rpc_request(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "get_menu", "arguments": {}},
            }
        )
        menu_payload = json.loads(call_resp["result"]["content"][0]["text"])
        self.assertEqual(len(menu_payload["items"]), 6)


if __name__ == "__main__":
    unittest.main()
