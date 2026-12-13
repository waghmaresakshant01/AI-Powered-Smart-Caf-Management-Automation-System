const mongoose = require("mongoose");

const orderLineSchema = new mongoose.Schema(
  {
    menuItem: { type: mongoose.Schema.Types.ObjectId, ref: "MenuItem" },
    id: { type: Number, required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    qty: { type: Number, required: true, min: 1 },
    subtotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    customerName: { type: String, required: true, trim: true, maxlength: 60 },
    serviceType: { type: String, default: "Counter Pickup", trim: true },
    specialInstructions: { type: String, default: "", trim: true, maxlength: 160 },
    clientRequestId: { type: String, default: "", index: true },
    items: { type: [orderLineSchema], required: true },
    menuSubtotal: { type: Number, required: true, min: 0 },
    additionalAmount: { type: Number, default: 0, min: 0 },
    additionalNote: { type: String, default: "", trim: true, maxlength: 100 },
    totalAmount: { type: Number, required: true, min: 0 },
    estimatedMinutes: { type: Number, default: 3, min: 1 },
    status: {
      type: String,
      enum: [
        "PLACED",
        "CONFIRMED",
        "SENT_TO_KITCHEN",
        "ACCEPTED",
        "PREPARING",
        "READY",
        "COMPLETED",
        "CANCELLED",
      ],
      default: "PLACED",
    },
    paymentMethod: {
      type: String,
      enum: ["Pending", "Cash", "UPI", "Card"],
      default: "Pending",
    },
    paymentStatus: {
      type: String,
      enum: ["Unpaid", "Paid"],
      default: "Unpaid",
    },
    inventoryDeducted: { type: Boolean, default: false },
    orderDate: { type: String, required: true, index: true },
    createdAtLabel: { type: String, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Order", orderSchema);
