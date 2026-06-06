import { createServerFn } from "@tanstack/react-start";
import type { Product } from "./procurement-data";

// Server-only catalog access. The dataset is never bundled into the client;
// it is fetched on demand via this RPC. Add auth checks here as the product
// gains a login flow.
export const getProductsFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<Product[]> => {
    const { PRODUCTS_DATA } = await import("./procurement-dataset.server");
    return PRODUCTS_DATA;
  },
);

interface RankVendorsInput {
  payload: unknown;
}

// Server-side proxy for the n8n vendor-ranking webhook. The webhook URL and
// optional shared secret never reach the browser. Set N8N_WEBHOOK_URL and
// (optionally) N8N_WEBHOOK_SECRET in Lovable Cloud → Secrets to override or
// authenticate the webhook.
export const rankVendorsFn = createServerFn({ method: "POST" })
  .inputValidator((input: RankVendorsInput) => {
    if (!input || typeof input !== "object" || !("payload" in input)) {
      throw new Error("Invalid input");
    }
    return input;
  })
  .handler(async ({ data }) => {
    const url =
      process.env.N8N_WEBHOOK_URL ??
      "https://capora.app.n8n.cloud/webhook/vendor-ranking";
    const secret = process.env.N8N_WEBHOOK_SECRET;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (secret) headers["X-Webhook-Secret"] = secret;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 55000);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(data.payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        console.error(`n8n webhook returned ${res.status}`);
        return { error: `Webhook returned ${res.status}` };
      }
      const body = await res.json();
      return Array.isArray(body) ? (body[0] ?? {}) : body;
    } catch (err) {
      // Don't surface AbortError / network errors as a runtime crash —
      // return an empty result so the client falls back to local ranking.
      const message = err instanceof Error ? err.message : String(err);
      console.error("n8n webhook call failed:", message);
      return { error: message };
    } finally {
      clearTimeout(timeout);
    }
  });
