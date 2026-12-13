"""BrewSync AI — Model Context Protocol (MCP) Stdio Server.

Implements JSON-RPC 2.0 over stdin/stdout with zero external dependencies,
exposing live BrewSync cafe tools to MCP-compatible AI clients.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from typing import Any

import rag_engine
import server

TOOLS = [
    {
        "name": "get_menu",
        "description": "List all available drinks and prices from the BrewSync AI SQLite menu.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "get_daily_sales",
        "description": "Retrieve today's gross sales, subtracted purchases, net closing sales, and item breakdown.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "query_cafe_kb",
        "description": "Query the BrewSync RAG engine for drink recipes, SOPs, and live sales metrics.",
        "inputSchema": {
            "type": "object",
            "properties": {"query": {"type": "string", "description": "Question about menu, SOP, or sales."}},
            "required": ["query"],
        },
    },
    {
        "name": "record_purchase",
        "description": "Record a cafe supply purchase (expense) subtracted from today's daily sales.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "amount": {"type": "integer", "description": "Amount in INR (> 0)."},
                "note": {"type": "string", "description": "Item or reason purchased."},
            },
            "required": ["amount", "note"],
        },
    },
]


def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Execute a BrewSync MCP tool against SQLite and return structured text content."""
    server.init_db()
    with server.get_db() as conn:
        if name == "get_menu":
            rows = [dict(r) for r in conn.execute("SELECT id, name, price, available FROM menu_items ORDER BY id").fetchall()]
            result_data: Any = {"items": rows}
        elif name == "get_daily_sales":
            result_data = server.compute_daily_sales(conn)
        elif name == "query_cafe_kb":
            query = str(arguments.get("query", "")).strip()
            daily = server.compute_daily_sales(conn)
            menu_rows = [dict(r) for r in conn.execute("SELECT * FROM menu_items ORDER BY id").fetchall()]
            result_data = rag_engine.answer_query(query, daily_sales=daily, menu_items=menu_rows)
        elif name == "record_purchase":
            amount = int(arguments.get("amount", 0))
            note = str(arguments.get("note", "")).strip() or "Supply Purchase"
            if amount <= 0:
                raise ValueError("Purchase amount must be greater than 0.")
            now = datetime.now()
            conn.execute(
                "INSERT INTO daily_adjustments (amount, note, entry_type, adjustment_date, created_at) VALUES (?, ?, 'purchase', ?, ?)",
                (amount, note[:60], now.strftime("%Y-%m-%d"), now.strftime("%I:%M %p")),
            )
            result_data = {"recorded": {"amount": amount, "note": note}, "daily_sales": server.compute_daily_sales(conn)}
        else:
            raise ValueError(f"Unknown tool: {name}")

    return {"content": [{"type": "text", "text": json.dumps(result_data, indent=2)}]}


def handle_rpc_request(request: dict[str, Any]) -> dict[str, Any] | None:
    """Process one JSON-RPC 2.0 MCP message and return a response (or None for notifications)."""
    req_id = request.get("id")
    method = request.get("method", "")
    params = request.get("params") or {}

    if method == "notifications/initialized":
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "serverInfo": {"name": "brewsync-mcp", "version": "1.0.0"},
                "capabilities": {"tools": {}},
            },
        }

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}

    if method == "tools/call":
        tool_name = str(params.get("name", ""))
        arguments = params.get("arguments") or {}
        try:
            tool_result = call_tool(tool_name, arguments)
            return {"jsonrpc": "2.0", "id": req_id, "result": tool_result}
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"isError": True, "content": [{"type": "text", "text": str(exc)}]},
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def serve_stdio() -> None:
    """Run the MCP server loop over standard input/output."""
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req = json.loads(line)
        resp = handle_rpc_request(req)
        if resp is not None:
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    serve_stdio()
