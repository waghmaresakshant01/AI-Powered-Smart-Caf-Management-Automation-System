const mongoose = require("mongoose");

const ingredientSchema = new mongoose.Schema(
  {
    inventoryItem: { type: mongoose.Schema.Types.ObjectId, ref: "Inventory" },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0 },
    unit: { type: String, required: true },
  },
  { _id: false }
);

const recipeSchema = new mongoose.Schema(
  {
    menuItem: { type: mongoose.Schema.Types.ObjectId, ref: "MenuItem", required: true },
    legacyMenuId: { type: Number, index: true },
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    ingredients: { type: [ingredientSchema], default: [] },
    steps: { type: [String], default: [] },
    prepMinutes: { type: Number, default: 3, min: 1 },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Recipe", recipeSchema);
