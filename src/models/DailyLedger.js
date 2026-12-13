const mongoose = require("mongoose");

const dailyAdjustmentSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 1 },
    note: { type: String, required: true, trim: true, maxlength: 80 },
    entryType: {
      type: String,
      enum: ["addition", "purchase"],
      default: "addition",
    },
    adjustmentDate: { type: String, required: true, index: true },
    createdAtLabel: { type: String, required: true },
  },
  { timestamps: true }
);

const dailyClosingSchema = new mongoose.Schema(
  {
    billNo: { type: String, required: true, unique: true },
    closingDate: { type: String, required: true, index: true },
    closedAt: { type: String, required: true },
    grossSales: { type: Number, required: true },
    purchasesTotal: { type: Number, required: true },
    netSales: { type: Number, required: true },
    billSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

const DailyAdjustment = mongoose.model("DailyAdjustment", dailyAdjustmentSchema);
const DailyClosing = mongoose.model("DailyClosing", dailyClosingSchema);

module.exports = { DailyAdjustment, DailyClosing };
