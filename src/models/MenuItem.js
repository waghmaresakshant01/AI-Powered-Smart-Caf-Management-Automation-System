const mongoose = require("mongoose");

const menuItemSchema = new mongoose.Schema(
  {
    legacyId: { type: Number, unique: true, index: true },
    slug: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    price: { type: Number, required: true, min: 1 },
    note: { type: String, required: true, trim: true, maxlength: 180 },
    prepMinutes: { type: Number, default: 3, min: 1, max: 60 },
    image: { type: String, required: true, trim: true },
    available: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("MenuItem", menuItemSchema);
