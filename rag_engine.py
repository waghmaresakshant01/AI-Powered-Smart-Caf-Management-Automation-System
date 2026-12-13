"""Lightweight RAG (Retrieval-Augmented Generation) engine for BrewSync AI.

Uses TF-IDF cosine similarity over the local café knowledge base plus live
SQLite menu and daily sales state to answer staff/customer questions with
grounded citations and zero external dependencies.
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any

KB_PATH = Path(__file__).resolve().parent / "data" / "cafe_kb.json"
TOKEN_RE = re.compile(r"[a-z0-9]+")


def tokenize(text: str) -> list[str]:
    """Lowercase alphanumeric tokenizer."""
    return TOKEN_RE.findall(text.lower())


def load_kb_documents() -> list[dict[str, str]]:
    """Load static café SOP & recipe documents from JSON."""
    if not KB_PATH.exists():
        return []
    return json.loads(KB_PATH.read_text(encoding="utf-8"))


def score_documents(query: str, docs: list[dict[str, str]], top_k: int = 3) -> list[dict[str, Any]]:
    """Rank documents against the query using TF-IDF cosine similarity."""
    query_tokens = tokenize(query)
    if not query_tokens or not docs:
        return []

    doc_tokens_list = [tokenize(f"{d['title']} {d['category']} {d['content']}") for d in docs]
    num_docs = len(docs)
    doc_freq: Counter[str] = Counter()
    for tokens in doc_tokens_list:
        doc_freq.update(set(tokens))

    def tfidf_vector(tokens: list[str]) -> dict[str, float]:
        tf = Counter(tokens)
        total = max(len(tokens), 1)
        vec: dict[str, float] = {}
        for term, count in tf.items():
            idf = math.log((1 + num_docs) / (1 + doc_freq.get(term, 0))) + 1.0
            vec[term] = (count / total) * idf
        return vec

    q_vec = tfidf_vector(query_tokens)
    q_norm = math.sqrt(sum(v * v for v in q_vec.values())) or 1.0

    scored: list[dict[str, Any]] = []
    for doc, d_tokens in zip(docs, doc_tokens_list):
        d_vec = tfidf_vector(d_tokens)
        d_norm = math.sqrt(sum(v * v for v in d_vec.values())) or 1.0
        dot = sum(q_vec[t] * d_vec.get(t, 0.0) for t in q_vec)
        similarity = dot / (q_norm * d_norm)
        if similarity > 0:
            scored.append(
                {
                    "id": doc["id"],
                    "title": doc["title"],
                    "category": doc["category"],
                    "content": doc["content"],
                    "score": round(similarity, 3),
                }
            )

    scored.sort(key=lambda item: item["score"], reverse=True)
    return scored[:top_k]


def answer_query(
    query: str,
    daily_sales: dict[str, Any] | None = None,
    menu_items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Retrieve matching knowledge chunks and augment with live SQLite metrics."""
    clean_query = query.strip()
    docs = list(load_kb_documents())

    # Augment index dynamically with any newly added menu items from SQLite
    if menu_items:
        existing_titles = {d["title"].lower() for d in docs}
        for item in menu_items:
            title = f"{item['name']} (Rs. {item['price']})"
            if not any(item["name"].lower() in t for t in existing_titles):
                avail = "Available" if item["available"] else "Currently Sold Out"
                docs.append(
                    {
                        "id": f"live-menu-{item['id']}",
                        "category": "Live Menu Item",
                        "title": title,
                        "content": f"{item['note']} Prep time: {item['prep_minutes']} minutes. Status: {avail}.",
                    }
                )

    matches = score_documents(clean_query, docs, top_k=2)

    q_lower = clean_query.lower()
    live_context = ""
    if daily_sales and any(
        kw in q_lower for kw in ("sales", "revenue", "purchase", "net", "profit", "order", "today", "cup")
    ):
        live_context = (
            f"Live Today ({daily_sales['date_label']}): {daily_sales['order_count']} order(s), "
            f"{daily_sales['cups_sold']} cup(s), Gross Rs.{daily_sales['gross_daily_sales']}, "
            f"Purchases -Rs.{daily_sales['purchases_total']}, Net Rs.{daily_sales['net_daily_sales']}."
        )

    if not matches and not live_context:
        return {
            "query": clean_query,
            "answer": "No exact match in the BrewSync knowledge base. Try asking about a drink (e.g., Cranberry Cold Brew), prep times, daily sales, or closing SOP.",
            "sources": [],
        }

    answer_parts = []
    if live_context:
        answer_parts.append(live_context)
    if matches:
        answer_parts.append(f"{matches[0]['title']}: {matches[0]['content']}")

    return {
        "query": clean_query,
        "answer": " ".join(answer_parts),
        "sources": matches,
    }
