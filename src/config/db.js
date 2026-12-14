/**
 * MongoDB connection helper using Mongoose with serverless connection caching.
 */

const mongoose = require("mongoose");

let connectPromise = null;

async function connectDatabase(uri) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  if (mongoose.connection.readyState === 0) {
    connectPromise = null;
  }
  if (!connectPromise) {
    const targetUri =
      uri || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/brewsync_activity";
    mongoose.set("strictQuery", true);
    connectPromise = mongoose
      .connect(targetUri, { serverSelectionTimeoutMS: 8000 })
      .then((m) => m.connection)
      .catch((err) => {
        connectPromise = null;
        throw err;
      });
  }
  return connectPromise;
}

module.exports = { connectDatabase };
