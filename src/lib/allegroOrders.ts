import { prisma } from "@/lib/prisma";
import { getAllegroAccessTokenWithDebug } from "@/lib/allegro";

// Allegro orders sync – label printing only.
// Deliberately NO stock / expiration / warehouse / Allegro-stock side effects.

const ALLEGRO_API_URL = "https://api.allegro.pl";
const PAGE_LIMIT = 100;
const INITIAL_LOOKBACK_DAYS = 14;
const OVERLAP_MS = 60 * 60 * 1000; // re-check last hour to never miss an update

interface CheckoutFormLineItem {
  id: string;
  offer?: { id?: string; name?: string; external?: { id?: string } | null };
  quantity?: number;
  price?: { amount?: string; currency?: string };
  boughtAt?: string;
}

interface CheckoutForm {
  id: string;
  status: string;
  updatedAt?: string;
  marketplace?: { id?: string };
  buyer?: { login?: string; firstName?: string; lastName?: string };
  delivery?: { method?: { name?: string }; address?: { firstName?: string; lastName?: string } };
  fulfillment?: { status?: string };
  summary?: { totalToPay?: { amount?: string; currency?: string } };
  lineItems?: CheckoutFormLineItem[];
}

export interface AllegroOrderSyncResult {
  success: boolean;
  fetched: number;
  created: number;
  updated: number;
  since?: string;
  error?: string;
}

export function marketplaceToLanguage(marketplace?: string | null): "cs" | "pl" | "sk" | "hu" {
  switch (marketplace) {
    case "allegro-cz":
      return "cs";
    case "allegro-sk":
      return "sk";
    case "allegro-hu":
      return "hu";
    default:
      return "pl";
  }
}

function normalizeProductName(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .replace(/\s*-\s*Pomozte nepl[ýy]tvat\s*$/i, "")
    .replace(/\s*-\s*Pomoze nepl[ýy]tvat\s*$/i, "")
    .trim();
}

function formatPrice(amount?: string, currency?: string): string | null {
  if (!amount) return null;
  return currency ? `${amount} ${currency}` : amount;
}

async function fetchCheckoutForms(token: string, since: Date): Promise<CheckoutForm[]> {
  const userAgent =
    process.env.ALLEGRO_USER_AGENT || "VseBezLepku-Stock-Sync/1.0 (+https://vsebezlepku-orders.vercel.app)";
  const all: CheckoutForm[] = [];
  let offset = 0;

  while (true) {
    const params = new URLSearchParams({
      limit: String(PAGE_LIMIT),
      offset: String(offset),
      "updatedAt.gte": since.toISOString(),
      sort: "-updatedAt",
    });
    const res = await fetch(`${ALLEGRO_API_URL}/order/checkout-forms?${params}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.allegro.public.v1+json",
        "User-Agent": userAgent,
      },
      cache: "no-store",
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Allegro /order/checkout-forms vrátilo ${res.status}: ${text.slice(0, 500)}`);
    }
    const data = (await res.json()) as { checkoutForms?: CheckoutForm[]; totalCount?: number };
    const forms = data.checkoutForms || [];
    all.push(...forms);
    offset += forms.length;
    if (forms.length < PAGE_LIMIT || (data.totalCount !== undefined && offset >= data.totalCount)) break;
  }
  return all;
}

/**
 * Resolve the Czech (Shoptet) product name, URL and cs label for an Allegro line item.
 * offer.external.id is the Shoptet product code, so we go through it first.
 */
async function resolveProduct(productCode: string | null, offerName: string) {
  let productName = offerName;
  let productUrl: string | null = null;
  let labelId: string | null = null;

  if (productCode) {
    // 1. A Shoptet order item with the same code (best: has name, URL and usually the label)
    const prevItem = await prisma.orderItem.findFirst({
      where: { productCode },
      orderBy: [{ labelId: { sort: "desc", nulls: "last" } }, { order: { emailDate: "desc" } }],
      select: { productName: true, productUrl: true, labelId: true },
    });
    if (prevItem) {
      productName = prevItem.productName;
      productUrl = prevItem.productUrl;
      labelId = prevItem.labelId;
    } else {
      // 2. Stock product with the same code
      const stock = await prisma.stockProduct.findFirst({
        where: { code: productCode },
        select: { productName: true },
      });
      if (stock) productName = stock.productName;
    }
  }

  if (!labelId) {
    const normalized = normalizeProductName(productName);
    const label = await prisma.productLabel.findFirst({
      where: {
        language: "cs",
        OR: [
          { productName },
          { productName: normalized },
          ...(normalized.length > 10 ? [{ productName: { contains: normalized } }] : []),
        ],
      },
      select: { id: true },
    });
    labelId = label?.id || null;
  }

  return { productName, productUrl, labelId };
}

async function upsertCheckoutForm(form: CheckoutForm): Promise<"created" | "updated"> {
  const lineItems = form.lineItems || [];
  const boughtAtStr = lineItems.find((li) => li.boughtAt)?.boughtAt || form.updatedAt;
  const buyerName =
    [form.buyer?.firstName, form.buyer?.lastName].filter(Boolean).join(" ") ||
    [form.delivery?.address?.firstName, form.delivery?.address?.lastName].filter(Boolean).join(" ") ||
    null;

  const orderData = {
    marketplace: form.marketplace?.id || null,
    status: form.status,
    fulfillmentStatus: form.fulfillment?.status || null,
    buyerLogin: form.buyer?.login || null,
    buyerName,
    boughtAt: boughtAtStr ? new Date(boughtAtStr) : new Date(),
    allegroUpdatedAt: form.updatedAt ? new Date(form.updatedAt) : null,
    totalPrice: formatPrice(form.summary?.totalToPay?.amount, form.summary?.totalToPay?.currency),
    currency: form.summary?.totalToPay?.currency || null,
    deliveryMethod: form.delivery?.method?.name || null,
    rawJson: form as object,
  };

  const existing = await prisma.allegroOrder.findUnique({
    where: { checkoutFormId: form.id },
    select: { id: true },
  });

  const order = existing
    ? await prisma.allegroOrder.update({ where: { id: existing.id }, data: orderData })
    : await prisma.allegroOrder.create({ data: { checkoutFormId: form.id, ...orderData } });

  for (const li of lineItems) {
    const offerName = li.offer?.name || "(bez názvu)";
    const productCode = li.offer?.external?.id?.trim() || null;
    const quantity = li.quantity || 1;
    const unitPrice = formatPrice(li.price?.amount, li.price?.currency);

    const existingItem = await prisma.allegroOrderItem.findUnique({
      where: { lineItemId: li.id },
      select: { id: true, labelId: true },
    });

    if (existingItem) {
      // Keep resolved name / manually linked label; only refresh Allegro-side data.
      const data: { quantity: number; unitPrice: string | null; offerName: string; labelId?: string } = {
        quantity,
        unitPrice,
        offerName,
      };
      if (!existingItem.labelId) {
        const resolved = await resolveProduct(productCode, offerName);
        if (resolved.labelId) data.labelId = resolved.labelId;
      }
      await prisma.allegroOrderItem.update({ where: { id: existingItem.id }, data });
    } else {
      const resolved = await resolveProduct(productCode, offerName);
      await prisma.allegroOrderItem.create({
        data: {
          orderId: order.id,
          lineItemId: li.id,
          offerId: li.offer?.id || null,
          offerName,
          productName: resolved.productName,
          productCode,
          productUrl: resolved.productUrl,
          quantity,
          unitPrice,
          labelId: resolved.labelId,
        },
      });
    }
  }

  return existing ? "updated" : "created";
}

/**
 * Fetch Allegro orders updated since the last sync and upsert them. Idempotent.
 */
export async function syncAllegroOrders(options: { sinceDays?: number } = {}): Promise<AllegroOrderSyncResult> {
  const auth = await getAllegroAccessTokenWithDebug();
  if (!auth.token) {
    return { success: false, fetched: 0, created: 0, updated: 0, error: auth.error || "Chybí Allegro token" };
  }

  let since: Date;
  if (options.sinceDays) {
    since = new Date(Date.now() - options.sinceDays * 24 * 60 * 60 * 1000);
  } else {
    const latest = await prisma.allegroOrder.findFirst({
      where: { allegroUpdatedAt: { not: null } },
      orderBy: { allegroUpdatedAt: "desc" },
      select: { allegroUpdatedAt: true },
    });
    since = latest?.allegroUpdatedAt
      ? new Date(latest.allegroUpdatedAt.getTime() - OVERLAP_MS)
      : new Date(Date.now() - INITIAL_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  }

  try {
    const forms = await fetchCheckoutForms(auth.token, since);
    let created = 0;
    let updated = 0;
    for (const form of forms) {
      const r = await upsertCheckoutForm(form);
      if (r === "created") created++;
      else updated++;
    }
    console.log(
      `[AllegroOrders] Sync od ${since.toISOString()}: staženo ${forms.length}, nových ${created}, aktualizováno ${updated}`
    );
    return { success: true, fetched: forms.length, created, updated, since: since.toISOString() };
  } catch (err) {
    console.error("[AllegroOrders] Sync error:", err);
    return {
      success: false,
      fetched: 0,
      created: 0,
      updated: 0,
      since: since.toISOString(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
