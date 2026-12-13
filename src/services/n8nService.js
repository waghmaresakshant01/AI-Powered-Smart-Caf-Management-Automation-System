/**
 * BrewSync AI — Authenticated n8n Webhook Dispatcher (Phase 6B).
 * Signs outgoing event payloads with HMAC-SHA256 and tracks genuine delivery state.
 */

const crypto = require("crypto");

const deliveryHistory = [];

function getWebhookUrl() {
  return String(process.env.BREWSYNC_N8N_WEBHOOK_URL || "").trim();
}

function getWebhookSecret() {
  return String(process.env.N8N_WEBHOOK_SECRET || process.env.JWT_SECRET || "brewsync_n8n_secret").trim();
}

function signPayload(bodyString, timestamp) {
  return crypto
    .createHmac("sha256", getWebhookSecret())
    .update(`${timestamp}.${bodyString}`)
    .digest("hex");
}

function getIntegrationStatus() {
  const url = getWebhookUrl();
  return {
    configured: Boolean(url),
    webhookUrlSet: Boolean(url),
    recentDeliveries: deliveryHistory.slice(0, 10),
  };
}

async function triggerN8nWorkflow(eventName, data, overrideUrl) {
  const targetUrl = String(overrideUrl || getWebhookUrl()).trim();
  if (!targetUrl) {
    return {
      configured: false,
      delivered: false,
      reason: "BREWSYNC_N8N_WEBHOOK_URL is not configured.",
    };
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return {
      configured: true,
      delivered: false,
      reason: "Invalid n8n webhook URL.",
    };
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return {
      configured: true,
      delivered: false,
      reason: "Webhook URL must use http or https.",
    };
  }

  const timestamp = String(Date.now());
  const bodyString = JSON.stringify({ event: eventName, timestamp, data });
  const signature = signPayload(bodyString, timestamp);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const resp = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-brewsync-event": eventName,
        "x-brewsync-timestamp": timestamp,
        "x-brewsync-signature": `sha256=${signature}`,
      },
      body: bodyString,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const record = {
      event: eventName,
      statusCode: resp.status,
      delivered: resp.ok,
      at: new Date().toISOString(),
    };
    deliveryHistory.unshift(record);
    if (deliveryHistory.length > 20) deliveryHistory.pop();
    return { configured: true, ...record };
  } catch (err) {
    const record = {
      event: eventName,
      statusCode: 0,
      delivered: false,
      error: err.message,
      at: new Date().toISOString(),
    };
    deliveryHistory.unshift(record);
    if (deliveryHistory.length > 20) deliveryHistory.pop();
    return { configured: true, ...record };
  }
}

module.exports = {
  signPayload,
  getIntegrationStatus,
  triggerN8nWorkflow,
};
