/**
 * BrewSync AI — Trained RAG (Retrieval-Augmented Generation) Service.
 *
 * Indexes:
 *   1. Approved cafe SOPs & hours (data/cafe_kb.json)
 *   2. Live MongoDB MenuItems
 *   3. Live MongoDB Recipes (exact ingredients, quantities & steps — never invented)
 *   4. Live MongoDB Inventory stock & low-stock thresholds
 *   5. Live MongoDB Daily Sales, Purchases & Top-Drink insights
 */

const fs = require("fs");
const path = require("path");
const MenuItem = require("../models/MenuItem");
const Recipe = require("../models/Recipe");
const Inventory = require("../models/Inventory");
const { computeDailySales, computeStaffInsights } = require("./cafeService");

const KB_PATH = path.resolve(__dirname, "..", "..", "data", "cafe_kb.json");

const SYNONYM_MAP = {
  cost: ["price", "rs", "rupees"],
  rate: ["price", "rs"],
  much: ["price"],
  make: ["recipe", "ingredients", "steps"],
  prepare: ["recipe", "ingredients", "steps"],
  brew: ["recipe", "coffee"],
  ingredients: ["recipe"],
  ingredient: ["recipe"],
  revenue: ["sales", "net", "gross"],
  income: ["sales", "net"],
  profit: ["sales", "net"],
  earned: ["sales", "net"],
  expense: ["purchase", "purchases"],
  expenses: ["purchase", "purchases"],
  spent: ["purchase", "purchases"],
  stock: ["inventory", "threshold", "low"],
  shortage: ["inventory", "low"],
  running: ["inventory", "low"],
  popular: ["top", "demand"],
  best: ["top", "demand"],
  trending: ["top", "demand"],
  open: ["hours", "location"],
  timing: ["hours"],
  address: ["location", "nagpur"],
};

function tokenize(text) {
  const raw = String(text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  const expanded = [...raw];
  for (const word of raw) {
    if (SYNONYM_MAP[word]) {
      expanded.push(...SYNONYM_MAP[word]);
    }
  }
  return expanded;
}

function loadStaticKb() {
  if (!fs.existsSync(KB_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(KB_PATH, "utf-8"));
  } catch {
    return [];
  }
}

function scoreDocuments(query, docs, topK = 3) {
  const qTokens = tokenize(query);
  if (qTokens.length === 0 || docs.length === 0) return [];

  const docTokensList = docs.map((d) => tokenize(`${d.title} ${d.category} ${d.content}`));
  const numDocs = docs.length;
  const docFreq = new Map();

  for (const tokens of docTokensList) {
    for (const unique of new Set(tokens)) {
      docFreq.set(unique, (docFreq.get(unique) || 0) + 1);
    }
  }

  function tfidfVector(tokens) {
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    const len = Math.max(tokens.length, 1);
    const vec = new Map();
    for (const [term, count] of tf.entries()) {
      const idf = Math.log((1 + numDocs) / (1 + (docFreq.get(term) || 0))) + 1;
      vec.set(term, (count / len) * idf);
    }
    return vec;
  }

  const qVec = tfidfVector(qTokens);
  let qNormSq = 0;
  for (const v of qVec.values()) qNormSq += v * v;
  const qNorm = Math.sqrt(qNormSq) || 1;

  const scored = [];
  docs.forEach((doc, idx) => {
    const dVec = tfidfVector(docTokensList[idx]);
    let dNormSq = 0;
    for (const v of dVec.values()) dNormSq += v * v;
    const dNorm = Math.sqrt(dNormSq) || 1;

    let dot = 0;
    for (const [term, qWeight] of qVec.entries()) {
      dot += qWeight * (dVec.get(term) || 0);
    }

    const score = dot / (qNorm * dNorm);
    if (score > 0) {
      scored.push({
        id: doc.id,
        title: doc.title,
        category: doc.category,
        content: doc.content,
        score: Number(score.toFixed(3)),
      });
    }
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

async function buildKnowledgeCorpus() {
  const [menuItems, recipes, inventoryItems] = await Promise.all([
    MenuItem.find({}).sort({ legacyId: 1 }).lean(),
    Recipe.find({}).lean(),
    Inventory.find({}).lean(),
  ]);

  const docs = [];

  // 1. Live Recipes from MongoDB (highest precision for recipe questions)
  for (const r of recipes) {
    const ingText = (r.ingredients || [])
      .map((i) => `${i.quantity}${i.unit} ${i.name}`)
      .join(", ");
    const stepsText = (r.steps || []).map((s, idx) => `${idx + 1}. ${s}`).join(" ");
    docs.push({
      id: `recipe-${r.slug}`,
      category: "Verified Recipe",
      title: `${r.name} Recipe`,
      content: `Ingredients: ${ingText}. Preparation (${r.prepMinutes} min): ${stepsText}`,
    });
  }

  // 2. Live Menu Items from MongoDB
  for (const m of menuItems) {
    docs.push({
      id: `menu-${m.slug}`,
      category: "Live Menu",
      title: `${m.name} (Rs.${m.price})`,
      content: `${m.note} Price: Rs.${m.price}. Prep time: ${m.prepMinutes} minutes. Status: ${
        m.available ? "Available" : "Sold Out"
      }.`,
    });
  }

  // 3. Live Inventory Items from MongoDB
  for (const inv of inventoryItems) {
    const low = inv.quantity <= inv.lowStockThreshold;
    docs.push({
      id: `inv-${inv.sku}`,
      category: "Live Inventory",
      title: `${inv.name} Stock (${inv.quantity}${inv.unit})`,
      content: `${inv.name} (${inv.sku}) has ${inv.quantity}${inv.unit} in stock. Low-stock alert threshold is ${inv.lowStockThreshold}${inv.unit}. Status: ${
        low ? "LOW STOCK ALERT" : "Healthy stock"
      }.`,
    });
  }

  // 4. Static Cafe SOPs (filter out duplicate static menu items since live MongoDB MenuItems cover them)
  for (const s of loadStaticKb()) {
    if (s.category === "Menu & Recipe") continue;
    docs.push(s);
  }

  return { docs, menuItems, inventoryItems };
}

async function answerRagQuery(query) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) {
    return {
      query: "",
      answer: "Please ask a question about menu prices, verified recipes, inventory stock, or today's sales.",
      sources: [],
    };
  }

  const [{ docs, menuItems, inventoryItems }, dailySales, insights] = await Promise.all([
    buildKnowledgeCorpus(),
    computeDailySales(),
    computeStaffInsights(),
  ]);

  const qLower = cleanQuery.toLowerCase();
  const matches = scoreDocuments(cleanQuery, docs, 3);
  const answerParts = [];

  // Live Sales & Demand Context
  if (
    /(sale|revenue|income|profit|earned|purchase|expense|net|gross|order|cup|today|bill|closing|top|popular|best)/.test(
      qLower
    )
  ) {
    answerParts.push(
      `Live Today (${dailySales.date_label}): ${dailySales.order_count} order(s), ${dailySales.cups_sold} cup(s) sold. Menu Sales Rs.${dailySales.menu_sales}, +Additional Rs.${dailySales.additional_total}, Gross Rs.${dailySales.gross_daily_sales}, −Purchases Rs.${dailySales.purchases_total}, Net Sales Rs.${dailySales.net_daily_sales}. Top demand: ${insights.top_drink}.`
    );
  }

  // Live Inventory / Low-Stock Context
  if (/(stock|inventory|low|threshold|supply|supplies|milk|beans|ice|cups|syrup)/.test(qLower)) {
    const lowItems = inventoryItems.filter((i) => i.quantity <= i.lowStockThreshold);
    if (lowItems.length > 0) {
      answerParts.push(
        `Low-stock alert (${lowItems.length}): ` +
          lowItems.map((i) => `${i.name} (${i.quantity}${i.unit} <= ${i.lowStockThreshold}${i.unit})`).join(", ") +
          "."
      );
    } else if (/(low|alert|stock|inventory)/.test(qLower)) {
      answerParts.push(
        `All ${inventoryItems.length} inventory items are currently above their low-stock thresholds.`
      );
    }
  }

  // Full Menu Overview if user asks "menu" or "all drinks"
  if (/(full menu|all drinks|all items|what do you serve|menu list)/.test(qLower)) {
    answerParts.push(
      `Current Menu (${menuItems.length} items): ` +
        menuItems.map((m) => `${m.name} (Rs.${m.price}${m.available ? "" : ", Sold Out"})`).join(" · ") +
        "."
    );
  }

  // Top Retrieved RAG Document
  if (matches.length > 0 && answerParts.length === 0) {
    answerParts.push(`${matches[0].title}: ${matches[0].content}`);
    if (matches[1] && matches[1].score >= 0.28) {
      answerParts.push(`${matches[1].title}: ${matches[1].content}`);
    }
  } else if (matches.length > 0 && /(recipe|make|prepare|ingredient|price|how|sop|hours|where|location)/.test(qLower)) {
    answerParts.push(`${matches[0].title}: ${matches[0].content}`);
  }

  if (answerParts.length === 0) {
    return {
      query: cleanQuery,
      answer:
        "I couldn't find an exact match. Try asking: 'What is today's net sales?', 'Cranberry Cold Brew recipe', 'Check low stock inventory', or 'What is on the menu?'",
      sources: [],
    };
  }

  return {
    query: cleanQuery,
    answer: answerParts.join(" "),
    sources: matches,
  };
}

module.exports = { answerRagQuery, buildKnowledgeCorpus, scoreDocuments };
