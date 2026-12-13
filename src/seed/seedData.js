/**
 * Idempotent database seeder for BrewSync AI (MongoDB + Mongoose).
 * Seeds MenuItems, Inventory, Recipes, and default Staff/Kitchen/Admin Users.
 */

require("dotenv").config();
const bcrypt = require("bcryptjs");
const { connectDatabase } = require("../config/db");
const User = require("../models/User");
const MenuItem = require("../models/MenuItem");
const Inventory = require("../models/Inventory");
const Recipe = require("../models/Recipe");

const INITIAL_MENU = [
  {
    legacyId: 1,
    slug: "cranberry-cold-brew",
    name: "Cranberry Cold Brew",
    price: 169,
    note: "18-hour slow-steeped arabica over tart cranberry reduction.",
    prepMinutes: 3,
    image: "/images/cranberry-cold-brew.jpg",
    available: true,
  },
  {
    legacyId: 2,
    slug: "hazelnut-latte",
    name: "Hazelnut Latte",
    price: 159,
    note: "Double espresso swirled with chilled milk and roasted hazelnut.",
    prepMinutes: 4,
    image: "/images/hazelnut-latte.jpg",
    available: true,
  },
  {
    legacyId: 3,
    slug: "iced-latte",
    name: "Iced Latte",
    price: 139,
    note: "Smooth double shot poured over crystal ice and velvety cold milk.",
    prepMinutes: 3,
    image: "/images/iced-latte.jpg",
    available: true,
  },
  {
    legacyId: 4,
    slug: "vietnamese-iced-latte",
    name: "Vietnamese Iced Latte",
    price: 159,
    note: "Bold dark-roast brew layered with rich sweetened condensed milk.",
    prepMinutes: 4,
    image: "/images/vietnamese-iced-latte.jpg",
    available: true,
  },
  {
    legacyId: 5,
    slug: "cookie-frappe",
    name: "Cookie Frappe",
    price: 179,
    note: "Blended espresso cream topped with crushed cocoa cookies & drizzle.",
    prepMinutes: 5,
    image: "/images/cookie-frappe.jpg",
    available: true,
  },
  {
    legacyId: 6,
    slug: "iced-americano",
    name: "Iced Americano",
    price: 129,
    note: "Crisp double espresso pulled fresh over chilled water and ice.",
    prepMinutes: 2,
    image: "/images/iced-americano.jpg",
    available: true,
  },
];

const INITIAL_INVENTORY = [
  { sku: "INV-BEANS", name: "100% Arabica Coffee Beans", category: "Coffee", quantity: 5000, unit: "g", lowStockThreshold: 1000 },
  { sku: "INV-MILK", name: "Fresh Chilled Milk", category: "Dairy", quantity: 12000, unit: "ml", lowStockThreshold: 2500 },
  { sku: "INV-CRAN", name: "Cranberry Reduction", category: "Syrups", quantity: 2500, unit: "ml", lowStockThreshold: 500 },
  { sku: "INV-HAZEL", name: "Roasted Hazelnut Syrup", category: "Syrups", quantity: 2000, unit: "ml", lowStockThreshold: 400 },
  { sku: "INV-COND", name: "Sweetened Condensed Milk", category: "Dairy", quantity: 3000, unit: "ml", lowStockThreshold: 600 },
  { sku: "INV-COOKIE", name: "Crushed Cocoa Cookies", category: "Toppings", quantity: 1500, unit: "g", lowStockThreshold: 300 },
  { sku: "INV-ICE", name: "Crystal Ice Cubes", category: "Bar", quantity: 15000, unit: "g", lowStockThreshold: 3000 },
  { sku: "INV-CUPS", name: "12oz Cold Cups & Lids", category: "Packaging", quantity: 180, unit: "pcs", lowStockThreshold: 40 },
];

const RECIPE_SPECS = {
  "cranberry-cold-brew": {
    ingredients: [
      { sku: "INV-BEANS", name: "18-hr Cold Brew Concentrate", quantity: 120, unit: "ml" },
      { sku: "INV-CRAN", name: "Cranberry Reduction", quantity: 45, unit: "ml" },
      { sku: "INV-ICE", name: "Crystal Ice Cubes", quantity: 140, unit: "g" },
    ],
    steps: [
      "Fill a 12oz clear cup with crystal ice cubes.",
      "Pour 45ml chilled cranberry reduction at the base.",
      "Slowly float 120ml cold brew concentrate over the back of a bar spoon.",
    ],
  },
  "hazelnut-latte": {
    ingredients: [
      { sku: "INV-BEANS", name: "Double Espresso Shot", quantity: 18, unit: "g" },
      { sku: "INV-MILK", name: "Fresh Chilled Milk", quantity: 180, unit: "ml" },
      { sku: "INV-HAZEL", name: "Roasted Hazelnut Syrup", quantity: 20, unit: "ml" },
      { sku: "INV-ICE", name: "Crystal Ice Cubes", quantity: 120, unit: "g" },
    ],
    steps: [
      "Pump 20ml roasted hazelnut syrup into the cup.",
      "Add 120g crystal ice and 180ml chilled milk.",
      "Pull a fresh double espresso shot and pour over top.",
    ],
  },
  "iced-latte": {
    ingredients: [
      { sku: "INV-BEANS", name: "Double Espresso Shot", quantity: 18, unit: "g" },
      { sku: "INV-MILK", name: "Fresh Chilled Milk", quantity: 200, unit: "ml" },
      { sku: "INV-ICE", name: "Crystal Ice Cubes", quantity: 120, unit: "g" },
    ],
    steps: [
      "Add 120g crystal ice cubes to a clear cup.",
      "Pour 200ml fresh chilled milk.",
      "Pull double shot of Arabica espresso and swirl over milk.",
    ],
  },
  "vietnamese-iced-latte": {
    ingredients: [
      { sku: "INV-BEANS", name: "Dark Roast Espresso", quantity: 20, unit: "g" },
      { sku: "INV-COND", name: "Sweetened Condensed Milk", quantity: 35, unit: "ml" },
      { sku: "INV-MILK", name: "Chilled Milk", quantity: 100, unit: "ml" },
      { sku: "INV-ICE", name: "Crystal Ice Cubes", quantity: 130, unit: "g" },
    ],
    steps: [
      "Layer 35ml condensed milk at the bottom of the cup.",
      "Add crystal ice and chilled milk.",
      "Top with bold double espresso for distinct caramel layers.",
    ],
  },
  "cookie-frappe": {
    ingredients: [
      { sku: "INV-BEANS", name: "Espresso Shot", quantity: 18, unit: "g" },
      { sku: "INV-MILK", name: "Chilled Milk", quantity: 150, unit: "ml" },
      { sku: "INV-COOKIE", name: "Crushed Cocoa Cookies", quantity: 30, unit: "g" },
      { sku: "INV-ICE", name: "Crystal Ice Cubes", quantity: 150, unit: "g" },
    ],
    steps: [
      "Blend espresso, chilled milk, ice, and 20g cocoa cookies until smooth.",
      "Pour into frappe cup and crown with whipped cream.",
      "Garnish with remaining 10g cookie crumble and chocolate drizzle.",
    ],
  },
  "iced-americano": {
    ingredients: [
      { sku: "INV-BEANS", name: "Double Espresso Shot", quantity: 18, unit: "g" },
      { sku: "INV-ICE", name: "Crystal Ice Cubes", quantity: 140, unit: "g" },
    ],
    steps: [
      "Fill cup with 140g ice and 160ml filtered chilled water.",
      "Pull fresh double espresso shot directly over the water.",
    ],
  },
};

async function ensureSeedData() {
  // 1. Seed Users
  const defaultUsers = [
    { name: "Sakshant Admin", email: "admin@brewsync.local", role: "admin", pass: "admin123" },
    { name: "Counter Staff", email: "staff@brewsync.local", role: "staff", pass: "staff123" },
    { name: "Barista Kitchen", email: "kitchen@brewsync.local", role: "kitchen", pass: "kitchen123" },
    { name: "Guest Customer", email: "customer@brewsync.local", role: "customer", pass: "customer123" },
  ];

  for (const u of defaultUsers) {
    const exists = await User.findOne({ email: u.email });
    if (!exists) {
      const passwordHash = await bcrypt.hash(u.pass, 10);
      await User.create({ name: u.name, email: u.email, passwordHash, role: u.role });
    }
  }

  // 2. Seed MenuItems
  const menuBySlug = {};
  for (const item of INITIAL_MENU) {
    let doc = await MenuItem.findOne({ slug: item.slug });
    if (!doc) {
      doc = await MenuItem.create(item);
    }
    menuBySlug[item.slug] = doc;
  }

  // 3. Seed Inventory
  const invBySku = {};
  for (const inv of INITIAL_INVENTORY) {
    let doc = await Inventory.findOne({ sku: inv.sku });
    if (!doc) {
      doc = await Inventory.create(inv);
    }
    invBySku[inv.sku] = doc;
  }

  // 4. Seed Recipes
  for (const [slug, spec] of Object.entries(RECIPE_SPECS)) {
    const menuDoc = menuBySlug[slug];
    if (!menuDoc) continue;
    const exists = await Recipe.findOne({ slug });
    if (!exists) {
      await Recipe.create({
        menuItem: menuDoc._id,
        legacyMenuId: menuDoc.legacyId,
        slug,
        name: menuDoc.name,
        prepMinutes: menuDoc.prepMinutes,
        ingredients: spec.ingredients.map((ing) => ({
          inventoryItem: invBySku[ing.sku]?._id,
          name: ing.name,
          quantity: ing.quantity,
          unit: ing.unit,
        })),
        steps: spec.steps,
      });
    }
  }
}

if (require.main === module) {
  connectDatabase()
    .then(async () => {
      await ensureSeedData();
      console.log("BrewSync AI MongoDB seed completed.");
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed error:", err);
      process.exit(1);
    });
}

module.exports = { ensureSeedData };
