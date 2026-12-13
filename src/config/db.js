/**
 * MongoDB connection helper using Mongoose.
 */

const mongoose = require("mongoose");

async function connectDatabase(uri) {
  const targetUri = uri || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/brewsync_activity";
  mongoose.set("strictQuery", true);
  await mongoose.connect(targetUri);
  return mongoose.connection;
}

module.exports = { connectDatabase };
