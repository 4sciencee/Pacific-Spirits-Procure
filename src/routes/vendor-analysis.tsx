import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";

import {
  scoreSuppliers,
  weeksOfSupply,
  getRisk,
  getStatus,
  PRIORITY_WEIGHTS,
  PRIORITY_LABEL,
  PRIORITY_DESC,
  confidenceFor,
  fmtUSD,
  fmtUSD2,
  useProcurement,
  type PriorityKey,
  type Weights,
  type Supplier,
  type ScoredSupplier,
  type Product,
} from "@/lib/procurement-data";
import { getProductsFn, rankVendorsFn } from "@/lib/procurement.functions";
import { getVendorScoresByKey, type VendorScorecardRow } from "@/lib/vendor-scorecard";

import {
  PageHeader,
  KpiCard,
  Badge,
  SectionCard,
  SectionHeader,
  Stat,
  Button,
  buttonClass,
} from "@/components/procurement-ui";
import {
  Sparkles,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  Minus,
  Info,
  PackageSearch,
  Loader2,
  AlertTriangle,
} from "lucide-react";

const productsQuery = queryOptions({
  queryKey: ["products"],
  queryFn: () => getProductsFn(),
});

interface RankedSupplierResponse {
  ProductVendorKey?: string;
  productVendorKey?: string;
  vendorKey?: string;
  VendorName?: string;
  vendorName?: string;
  name?: string;
  rank?: number;
  Rank?: number;
  VendorRank?: number;
  score?: number;
  Score?: number;
  OverallVendorScore?: number;
  DynamicOverallVendorScore?: number;
  dynamicOverallVendorScore?: number;
  PriceWeight?: number;
  priceWeight?: number;
  SpeedWeight?: number;
  speedWeight?: number;
  ReliabilityWeight?: number;
  reliabilityWeight?: number;
  PaymentTermsWeight?: number;
  paymentTermsWeight?: number;
  landedUnitCost?: number;
  AvgLandedUnitCost?: number;
  leadTimeDays?: number;
  AvgLeadTimeDays?: number;
  leadTimeConsistency?: number;
  LeadTimeConsistency?: number;
  onTimeDeliveryRate?: number;
  OnTimeDeliveryRate?: number;
  fillRate?: number;
  AvgFillRate?: number;
  partialShipmentRate?: number;
  PartialShipmentRate?: number;
  paymentTermsDays?: number;
  AvgPaymentTermsDays?: number;
  paymentTermsFormatted?: string;
  PaymentTermsFormatted?: string;
  totalHistoricalSpend?: number;
  TotalHistoricalSpend?: number;
  priceScore?: number;
  PriceScore?: number;
  speedScore?: number;
  SpeedScore?: number;
  reliabilityScore?: number;
  ReliabilityScore?: number;
  paymentTermsScore?: number;
  PaymentTermsScore?: number;
  selectedSourcingPriority?: string;
  suggestedOrderQuantity?: number;
  estimatedTotalCost?: number;
  averageLeadTime?: number;
  confidenceLevel?: string;
  scoreGap?: number;
  [k: string]: unknown;
}

interface WebhookResponse {
  rankedSuppliers?: RankedSupplierResponse[];
  recommendedSupplier?: RankedSupplierResponse;
  recommendationRationale?: string;
  tradeoffSummary?: string;
  decisionConsiderations?: (string | { title?: string; label?: string; text?: string; description?: string })[];
  whyNotOtherSuppliers?: (
    | string
    | {
        vendorName?: string;
        VendorName?: string;
        name?: string;
        ProductVendorKey?: string;
        reason?: string;
        text?: string;
      }
  )[];
  managerInsight?: string;
  scoringWeights?: Record<string, number>;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
// Like num(), but treats 0 (and negatives) as "missing" — n8n sometimes
// returns 0 for suggestedOrderQuantity / estimatedTotalCost when those values
// aren't computed server-side, and we need to fall back to local data.
const posNum = (v: unknown): number | undefined => {
  const n = num(v);
  return n !== undefined && n > 0 ? n : undefined;
};
function firstNum(...vals: unknown[]): number | undefined {
  for (const v of vals) {
    const n = num(v);
    if (n !== undefined) return n;
  }
  return undefined;
}
function firstPos(...vals: unknown[]): number | undefined {
  for (const v of vals) {
    const n = posNum(v);
    if (n !== undefined) return n;
  }
  return undefined;
}

function pickKey(o: RankedSupplierResponse): string | undefined {
  return o.ProductVendorKey ?? o.productVendorKey ?? o.vendorKey;
}
function pickName(o: RankedSupplierResponse): string | undefined {
  return o.VendorName ?? o.vendorName ?? o.name;
}

function pickPaymentTermsLabel(o: RankedSupplierResponse | undefined): string | undefined {
  if (!o) return undefined;

  const formatted = o.paymentTermsFormatted ?? o.PaymentTermsFormatted;
  if (typeof formatted === "string" && formatted.trim()) return formatted.trim();

  const days = firstNum(o.paymentTermsDays, o.AvgPaymentTermsDays);
  return days !== undefined ? `Net ${Math.round(days)}` : undefined;
}
function parseRecommendedVendorName(rationale: string): string | undefined {
  const match = rationale.match(/^(.+?) is recommended under/);
  return match?.[1]?.trim();
}

function matchSupplier(product: Product, ref: RankedSupplierResponse | undefined): Supplier | undefined {
  if (!ref) return undefined;
  const key = pickKey(ref);
  if (key) {
    const byKey = product.suppliers.find((s) => s.id === key);
    if (byKey) return byKey;
  }
  const nm = pickName(ref)?.toLowerCase().trim();
  if (nm) {
    const byName = product.suppliers.find((s) => s.name.toLowerCase().trim() === nm);
    if (byName) return byName;
  }
  return undefined;
}

// Unified table-row shape — used whether values come from the n8n response or
// from the local CSV-derived dataset.
interface RankedRow {
  supplier: Supplier;
  rank: number;
  score: number;
  landedUnitCost: number;
  leadTimeDays: number;
  leadTimeConsistency: number;
  onTimeDeliveryRate: number;
  fillRate: number;
  partialShipmentRate: number;
  paymentTermsDays?: number;
  paymentTermsLabel: string;
  totalHistoricalSpend: number;
  priceScore?: number;
  speedScore?: number;
  reliabilityScore?: number;
  paymentTermsScore?: number;
  source: "api" | "local";
}

// Compute the composite sourcing score from the vendor scorecard CSV's raw
// PriceScore/SpeedScore/ReliabilityScore/PaymentTermsScore multiplied by the
// active sourcing-priority weights. This replaces DynamicOverallVendorScore
// (which uses stockout-risk-based weights and must never reach the UI) and
// the legacy min/max local re-derivation in scoreSuppliers().
function compositeFromCSV(supplierId: string, w: Weights): number | null {
  const sc = getVendorScoresByKey(supplierId);
  if (!sc) return null;
  const total = w.cost + w.speed + w.reliability + w.terms || 1;
  const composite =
    (sc.priceScore * w.cost +
      sc.speedScore * w.speed +
      sc.reliabilityScore * w.reliability +
      sc.paymentTermsScore * w.terms) /
    total;
  return +composite.toFixed(1);
}

function fromApi(
  product: Product,
  item: RankedSupplierResponse,
  rank: number,
  scoreOverride: number | null,
  localBreakdown?: { cost: number; speed: number; reliability: number; terms: number },
): RankedRow | null {
  const supplier = matchSupplier(product, item);
  if (!supplier) return null;
  const paymentDays = firstNum(item.paymentTermsDays, item.AvgPaymentTermsDays);
  return {
    supplier,
    rank: firstNum(item.rank, item.Rank, item.VendorRank) ?? rank,
    score: scoreOverride ?? 0,
    landedUnitCost: firstNum(item.landedUnitCost, item.AvgLandedUnitCost) ?? supplier.landedCost,
    leadTimeDays: firstNum(item.leadTimeDays, item.AvgLeadTimeDays) ?? supplier.leadTimeDays,
    leadTimeConsistency: firstNum(item.leadTimeConsistency, item.LeadTimeConsistency) ?? supplier.leadTimeConsistency,
    onTimeDeliveryRate: firstNum(item.onTimeDeliveryRate, item.OnTimeDeliveryRate) ?? supplier.onTimeDelivery,
    fillRate: firstNum(item.fillRate, item.AvgFillRate) ?? supplier.fillRate,
    partialShipmentRate: firstNum(item.partialShipmentRate, item.PartialShipmentRate) ?? supplier.partialShipmentRate,
    paymentTermsDays: paymentDays,
    paymentTermsLabel: paymentDays ? `Net ${Math.round(paymentDays)}` : supplier.paymentTerms,
    totalHistoricalSpend: firstNum(item.totalHistoricalSpend, item.TotalHistoricalSpend) ?? supplier.historicalSpend,
    priceScore: firstNum(item.priceScore, item.PriceScore) ?? localBreakdown?.cost,
    speedScore: firstNum(item.speedScore, item.SpeedScore) ?? localBreakdown?.speed,
    reliabilityScore: firstNum(item.reliabilityScore, item.ReliabilityScore) ?? localBreakdown?.reliability,
    paymentTermsScore: firstNum(item.paymentTermsScore, item.PaymentTermsScore) ?? localBreakdown?.terms,
    source: "api",
  };
}

function fromLocal(scored: ScoredSupplier, rank: number, scoreOverride: number | null): RankedRow {
  const s = scored.supplier;
  return {
    supplier: s,
    rank,
    score: scoreOverride ?? scored.score,
    landedUnitCost: s.landedCost,
    leadTimeDays: s.leadTimeDays,
    leadTimeConsistency: s.leadTimeConsistency,
    onTimeDeliveryRate: s.onTimeDelivery,
    fillRate: s.fillRate,
    partialShipmentRate: s.partialShipmentRate,
    paymentTermsLabel: s.paymentTerms,
    paymentTermsDays: paymentTermsDays(s.paymentTerms),
    totalHistoricalSpend: s.historicalSpend,
    priceScore: scored.breakdown.cost,
    speedScore: scored.breakdown.speed,
    reliabilityScore: scored.breakdown.reliability,
    paymentTermsScore: scored.breakdown.terms,
    source: "local",
  };
}

// n8n may return fractions (0..1) or percentages (0..100), and may use either
// {price,speed,reliability,paymentTerms} or {cost,speed,reliability,terms}.
function normalizeScoringWeights(
  raw?: Record<string, number>,
): { cost: number; speed: number; reliability: number; terms: number } | null {
  if (!raw) return null;
  const get = (...keys: string[]) => {
    for (const k of keys) {
      const v = raw[k];
      if (typeof v === "number" && Number.isFinite(v)) return v;
    }
    return undefined;
  };
  const cost = get("price", "cost", "Price", "Cost");
  const speed = get("speed", "Speed");
  const reliability = get("reliability", "Reliability");
  const terms = get("paymentTerms", "payment_terms", "terms", "PaymentTerms", "Terms");
  if (cost === undefined && speed === undefined && reliability === undefined && terms === undefined) return null;
  const vals = [cost, speed, reliability, terms].filter((v): v is number => v !== undefined);
  const sum = vals.reduce((a, b) => a + b, 0);
  const scale = sum > 0 && sum <= 1.5 ? 100 : 1;
  return {
    cost: Math.round((cost ?? 0) * scale),
    speed: Math.round((speed ?? 0) * scale),
    reliability: Math.round((reliability ?? 0) * scale),
    terms: Math.round((terms ?? 0) * scale),
  };
}

function paymentTermsDays(t: string): number {
  if (t.includes("45")) return 45;
  if (t.includes("30")) return 30;
  if (t.includes("15")) return 15;
  return 30;
}

// Derive the precomputed scorecard fields that the n8n CSV carries. The
// transformed local dataset doesn't keep the raw CSV scores, so we recompute
// equivalents from the supplier data using min/max normalization across the
// suppliers approved for this product. Without these fields, n8n's scoring
// logic falls back to 0.0.
interface ScorecardFields {
  PriceScore: number;
  SpeedScore: number;
  ReliabilityScore: number;
  PaymentTermsScore: number;
  OverallVendorScore: number;
  VendorRank: number;
  LeadTimeStdDev: number;
  AvgPaymentTermsDays: number;
  VendorNumber: string;
}
function computeScorecard(suppliers: Supplier[]): Map<string, ScorecardFields> {
  if (!suppliers.length) return new Map();
  const costs = suppliers.map((s) => s.landedCost);
  const leads = suppliers.map((s) => s.leadTimeDays);
  const minC = Math.min(...costs),
    maxC = Math.max(...costs);
  const minL = Math.min(...leads),
    maxL = Math.max(...leads);
  const partial = suppliers.map((s) => {
    const days = paymentTermsDays(s.paymentTerms);
    const PriceScore = maxC === minC ? 100 : +(100 * (1 - (s.landedCost - minC) / (maxC - minC))).toFixed(1);
    const SpeedScore = maxL === minL ? 100 : +(100 * (1 - (s.leadTimeDays - minL) / (maxL - minL))).toFixed(1);
    const ReliabilityScore = +(s.onTimeDelivery * 0.5 + s.fillRate * 0.35 + s.leadTimeConsistency * 0.15).toFixed(1);
    const PaymentTermsScore = +Math.min(100, (days / 45) * 100).toFixed(1);
    // Balanced default OverallVendorScore (cost 25, speed 25, reliability 35, terms 15).
    const OverallVendorScore = +(
      PriceScore * 0.25 +
      SpeedScore * 0.25 +
      ReliabilityScore * 0.35 +
      PaymentTermsScore * 0.15
    ).toFixed(1);
    const LeadTimeStdDev = +Math.max(0, (100 - s.leadTimeConsistency) / 25).toFixed(2);
    const VendorNumber = s.id.includes("-") ? s.id.split("-").slice(1).join("-") : s.id;
    return {
      id: s.id,
      fields: {
        PriceScore,
        SpeedScore,
        ReliabilityScore,
        PaymentTermsScore,
        OverallVendorScore,
        VendorRank: 0,
        LeadTimeStdDev,
        AvgPaymentTermsDays: days,
        VendorNumber,
      } as ScorecardFields,
    };
  });
  const ranked = [...partial].sort((a, b) => b.fields.OverallVendorScore - a.fields.OverallVendorScore);
  ranked.forEach((r, i) => (r.fields.VendorRank = i + 1));
  return new Map(partial.map((p) => [p.id, p.fields]));
}

function buildWebhookPayload(product: Product, priority: PriorityKey, customWeights: Weights) {
  const activeWeights = priority === "custom" ? customWeights : PRIORITY_WEIGHTS[priority];
  const localScorecard = computeScorecard(product.suppliers); // local fallback for fields not in CSV
  const appliedWeights = {
    price: +(activeWeights.cost / 100).toFixed(2),
    speed: +(activeWeights.speed / 100).toFixed(2),
    reliability: +(activeWeights.reliability / 100).toFixed(2),
    paymentTerms: +(activeWeights.terms / 100).toFixed(2),
  };
  return {
    product: {
      ProductID: product.id,
      ProductName: product.name,
      Size: product.size,
      Category: product.category,
      OnHand: product.onHand,
      CurrentStock: product.onHand,
      ReorderPoint: product.reorderPoint,
      WeeklyDemand: product.weeklyDemand,
      WeeksOfSupply: weeksOfSupply(product),
      StockoutRisk: getRisk(product) === "high" ? "High" : getRisk(product) === "medium" ? "Medium" : "Low",
      SuggestedOrderQty: product.suggestedOrderQty,
      RecommendedOrderQuantity: product.suggestedOrderQty,
      recommendedOrderQuantity: product.suggestedOrderQty,
      RecommendedProductVendorKey: product.recommendedSupplierId ?? null,
    },
    sourcingPriority: PRIORITY_LABEL[priority],
    appliedWeights,
    customWeights: priority === "custom" ? appliedWeights : null,
    suppliers: product.suppliers.map((s) => {
      const local = localScorecard.get(s.id)!;
      const csv = getVendorScoresByKey(s.id);
      const days = local.AvgPaymentTermsDays;
      return {
        ProductID: product.id,
        VendorNumber: local.VendorNumber,
        ProductVendorKey: s.id,
        VendorName: s.name,
        AvgLandedUnitCost: s.landedCost,
        AvgLeadTimeDays: s.leadTimeDays,
        LeadTimeStdDev: local.LeadTimeStdDev,
        OnTimeDeliveryRate: s.onTimeDelivery,
        AvgFillRate: s.fillRate,
        PartialShipmentRate: s.partialShipmentRate,
        AvgPaymentTermsDays: days,
        paymentTermsFormatted: `Net ${Math.round(days)}`,
        TotalHistoricalSpend: s.historicalSpend,
        PriceScore: csv?.priceScore ?? local.PriceScore,
        SpeedScore: csv?.speedScore ?? local.SpeedScore,
        ReliabilityScore: csv?.reliabilityScore ?? local.ReliabilityScore,
        PaymentTermsScore: csv?.paymentTermsScore ?? local.PaymentTermsScore,
        LeadTimeConsistency: s.leadTimeConsistency,
        Trend: s.trend,
      };
    }),
    purchaseHistory: product.suppliers.flatMap((s) =>
      s.recentOrders.map((o) => ({
        ProductID: product.id,
        ProductVendorKey: s.id,
        VendorName: s.name,
        OrderDate: o.date,
        OrderQty: o.qty,
        OnTime: o.onTime,
        FillRate: o.fillRate,
        UnitCost: o.unitCost,
      })),
    ),
    defaultRecommendation: (() => {
      const rid = product.recommendedSupplierId;
      if (!rid) return null;
      const s = product.suppliers.find((x) => x.id === rid);
      if (!s) return null;
      const local = localScorecard.get(s.id)!;
      const qty = product.suggestedOrderQty;
      return {
        ProductID: product.id,
        RecommendedProductVendorKey: s.id,
        VendorName: s.name,
        AvgLandedUnitCost: s.landedCost,
        AvgLeadTimeDays: s.leadTimeDays,
        OnTimeDeliveryRate: s.onTimeDelivery,
        AvgFillRate: s.fillRate,
        AvgPaymentTermsDays: local.AvgPaymentTermsDays,
        paymentTermsFormatted: `Net ${Math.round(local.AvgPaymentTermsDays)}`,
        RecommendedOrderQuantity: qty,
        EstimatedOrderCost: +(s.landedCost * qty).toFixed(2),
      };
    })(),
  };
}

// Strip AI sentences that contradict the visible inventory context. The n8n
// LLM occasionally claims "RecommendedOrderQuantity = 0" or "no replenishment
// is required" because the upstream rule passes 0 when it can't compute a
// quantity. When the product is genuinely below its reorder point and a
// non-zero suggested order exists, those sentences are misleading.
function sanitizeReplenishmentText(text: string | undefined, needsReplenishment: boolean): string | undefined {
  if (!text || !needsReplenishment) return text;
  const patterns = [
    /[^.!?]*\bno (?:replenishment|reorder)[^.!?]*is (?:required|needed|necessary)[^.!?]*[.!?]/gi,
    /[^.!?]*\bno\s+replenishment\s+(?:is\s+)?(?:required|needed|necessary)[^.!?]*[.!?]/gi,
    /[^.!?]*\b(?:reorder|replenishment)\s+is\s+not\s+(?:required|needed|necessary)[^.!?]*[.!?]/gi,
    /[^.!?]*\brecommended\s*order\s*quantity[^.!?]*\b(?:is|=|of)\s*0\b[^.!?]*[.!?]/gi,
    /[^.!?]*\bRecommendedOrderQuantity[^.!?]*\b(?:is|=|of)\s*0\b[^.!?]*[.!?]/gi,
    /[^.!?]*\b(?:order\s+)?quantity\s*(?:is|=|of)\s*0\b[^.!?]*[.!?]/gi,
    /[^.!?]*\b0\s+units?\b[^.!?]*[.!?]/gi,
    /[^.!?]*\bestimated\s+(?:replenishment\s+|order\s+|total\s+)?cost[^.!?]*\$?\s*0(?:\.0+)?\b[^.!?]*[.!?]/gi,
    /[^.!?]*\$\s*0(?:\.0+)?\b[^.!?]*(?:cost|replenishment|order)[^.!?]*[.!?]/gi,
  ];
  let out = text;
  for (const p of patterns) out = out.replace(p, "");
  return out.replace(/\s{2,}/g, " ").trim();
}

function considerationText(c: string | { title?: string; label?: string; text?: string; description?: string }): {
  title?: string;
  body: string;
} {
  if (typeof c === "string") return { body: c };
  return { title: c.title ?? c.label, body: c.text ?? c.description ?? "" };
}
function whyNotText(
  c:
    | string
    | {
        vendorName?: string;
        VendorName?: string;
        name?: string;
        ProductVendorKey?: string;
        reason?: string;
        text?: string;
      },
): { name?: string; key?: string; body: string } {
  if (typeof c === "string") return { body: c };
  return { name: c.VendorName ?? c.vendorName ?? c.name, key: c.ProductVendorKey, body: c.reason ?? c.text ?? "" };
}

export const Route = createFileRoute("/vendor-analysis")({
  head: () => ({
    meta: [
      { title: "Vendor Analysis · Pacific Spirits Co." },
      {
        name: "description",
        content:
          "Compare approved suppliers, generate explainable supplier rankings, and choose the best source for each product.",
      },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(productsQuery),
  component: VendorAnalysisPage,
});

const PRIORITIES: PriorityKey[] = ["urgent", "cost", "balanced", "custom"];

function trendLabel(t: Supplier["trend"]) {
  return t === "improving" ? "Improving" : t === "declining" ? "Declining" : "Stable";
}

// First-half vs second-half summary for supplier history.
function splitPerformance(s: Supplier) {
  const orders = [...s.recentOrders].sort((a, b) => a.date.localeCompare(b.date));
  if (orders.length < 2) return null;
  const mid = Math.ceil(orders.length / 2);
  const first = orders.slice(0, mid);
  const second = orders.slice(mid);
  const otd = (arr: typeof orders) => Math.round((arr.filter((o) => o.onTime).length / arr.length) * 100);
  const fill = (arr: typeof orders) => Math.round(arr.reduce((a, o) => a + o.fillRate, 0) / arr.length);
  return {
    otdFirst: otd(first),
    otdSecond: otd(second),
    fillFirst: fill(first),
    fillSecond: fill(second),
    lastOrder: orders[orders.length - 1].date,
  };
}

type TrendKey = "otd" | "fill" | "lead" | "cost";
const TREND_TABS: { key: TrendKey; label: string }[] = [
  { key: "otd", label: "On-Time Delivery" },
  { key: "fill", label: "Fill Rate" },
  { key: "lead", label: "Lead Time" },
  { key: "cost", label: "Unit Cost" },
];

function TrendChart({
  values,
  format,
  xLabels,
  clamp,
}: {
  values: number[];
  format: (v: number) => string;
  xLabels: string[];
  clamp?: { min: number; max: number; tightenWhenAbove?: number };
}) {
  if (values.length < 2) return null;
  const w = 520,
    h = 180;
  const padL = 44,
    padR = 16,
    padT = 14,
    padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = rawMax - rawMin || Math.max(1, Math.abs(rawMax) * 0.1);
  // Pad the domain a little so the line never hugs the top/bottom axis.
  let min = rawMin - span * 0.15;
  let max = rawMax + span * 0.15;
  if (clamp) {
    // For percent-style metrics, never display values outside the real metric
    // domain (e.g. >100% for OTD/fill rate). Optionally tighten the floor when
    // every observation is comfortably high so subtle movement is still visible.
    const floor =
      clamp.tightenWhenAbove !== undefined && rawMin >= clamp.tightenWhenAbove ? clamp.tightenWhenAbove : clamp.min;
    min = Math.max(clamp.min, Math.min(min, floor));
    max = Math.min(clamp.max, max);
    if (max - min < 1) max = Math.min(clamp.max, min + 1);
  }
  const range = max - min;

  const stepX = innerW / (values.length - 1);
  const points = values.map((v, i) => {
    const x = padL + i * stepX;
    const y = padT + innerH * (1 - (v - min) / range);
    return [x, y] as const;
  });

  // Smooth path using Catmull-Rom -> cubic bezier (tension 0.5) clamped to chart area.
  const path = (() => {
    if (points.length < 3)
      return points.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i - 1] ?? points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] ?? p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    return d;
  })();

  // 4 horizontal gridlines (including top and bottom axis lines).
  const ticks = 4;
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => {
    const v = max - (range * i) / ticks;
    const y = padT + (innerH * i) / ticks;
    return { v, y };
  });

  // Show at most ~5 x labels evenly distributed to avoid overlap.
  const maxXLabels = Math.min(5, xLabels.length);
  const xStride = Math.max(1, Math.round((xLabels.length - 1) / (maxXLabels - 1)));
  const xLabelIdx = new Set<number>();
  for (let i = 0; i < xLabels.length; i += xStride) xLabelIdx.add(i);
  xLabelIdx.add(xLabels.length - 1);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[180px]" preserveAspectRatio="none">
      {/* Gridlines */}
      {yTicks.map((t, i) => (
        <line
          key={i}
          x1={padL}
          x2={w - padR}
          y1={t.y}
          y2={t.y}
          stroke="currentColor"
          className="text-border"
          strokeWidth={i === 0 || i === ticks ? 1 : 1}
          opacity={i === ticks ? 0.9 : 0.35}
        />
      ))}
      {/* Y-axis */}
      <line
        x1={padL}
        y1={padT}
        x2={padL}
        y2={h - padB}
        stroke="currentColor"
        className="text-border"
        strokeWidth={1}
        opacity={0.9}
      />
      {/* Y labels */}
      {yTicks.map((t, i) => (
        <text
          key={`yl-${i}`}
          x={padL - 6}
          y={t.y + 3}
          textAnchor="end"
          className="fill-current text-muted-foreground"
          fontSize={10}
        >
          {format(t.v)}
        </text>
      ))}
      {/* X labels */}
      {points.map(([x], i) =>
        xLabelIdx.has(i) ? (
          <text
            key={`xl-${i}`}
            x={x}
            y={h - padB + 14}
            textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}
            className="fill-current text-muted-foreground"
            fontSize={10}
          >
            {xLabels[i]}
          </text>
        ) : null,
      )}
      {/* Area + line */}
      <path
        d={`${path} L${points[points.length - 1][0].toFixed(1)},${h - padB} L${padL},${h - padB} Z`}
        fill="var(--primary)"
        opacity={0.07}
      />
      <path
        d={path}
        fill="none"
        stroke="var(--primary)"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Points */}
      {points.map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i === points.length - 1 ? 3 : 2.4}
          fill="var(--background)"
          stroke="var(--primary)"
          strokeWidth={1.5}
        />
      ))}
    </svg>
  );
}

function direction(values: number[]): "up" | "down" | "flat" {
  if (values.length < 2) return "flat";
  const first = values.slice(0, Math.ceil(values.length / 2));
  const second = values.slice(Math.floor(values.length / 2));
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const d = avg(second) - avg(first);
  const threshold = Math.abs(avg(first)) * 0.03;
  if (d > threshold) return "up";
  if (d < -threshold) return "down";
  return "flat";
}

function SupplierHistoryCard({ s, isTop }: { s: Supplier; isTop: boolean }) {
  const [tab, setTab] = useState<TrendKey>("otd");
  const orders = useMemo(() => [...s.recentOrders].sort((a, b) => a.date.localeCompare(b.date)), [s.recentOrders]);

  const otd = Math.round((orders.filter((o) => o.onTime).length / orders.length) * 100);
  const avgFill = Math.round(orders.reduce((a, o) => a + o.fillRate, 0) / orders.length);
  const partials = orders.filter((o) => o.fillRate < 100).length;
  const lastOrder = orders[orders.length - 1].date;

  // Per-order series for each tab. OTD uses a rolling on-time percentage so the
  // chart reads as a trend rather than a binary toggle. Lead time is synthesized
  // from on-time status (late orders run 2-3 days longer than the supplier average).
  const otdSeries = orders.map((_, i) => {
    const slice = orders.slice(0, i + 1);
    return Math.round((slice.filter((o) => o.onTime).length / slice.length) * 100);
  });
  const fillSeries = orders.map((o) => o.fillRate);
  const leadSeries = orders.map((o, i) => (o.onTime ? s.leadTimeDays : s.leadTimeDays + 2 + (i % 2)));
  const costSeries = orders.map((o) => o.unitCost);

  const series = { otd: otdSeries, fill: fillSeries, lead: leadSeries, cost: costSeries }[tab];
  const fmt = {
    otd: (v: number) => `${Math.round(v)}%`,
    fill: (v: number) => `${Math.round(v)}%`,
    lead: (v: number) => `${v.toFixed(0)}d`,
    cost: (v: number) => fmtUSD2(v),
  }[tab];

  const dir = direction(series);
  const last = series[series.length - 1];
  const first = series[0];

  const insight = (() => {
    const delta = last - first;
    const fmtDelta =
      tab === "cost" ? fmtUSD2(Math.abs(delta)) : `${Math.abs(Math.round(delta))}${tab === "lead" ? " days" : "%"}`;
    if (tab === "otd") {
      if (dir === "up")
        return `On-time delivery improved from ${first}% to ${last}% across recent orders. ${partials > 0 ? `${partials} of the last ${orders.length} orders shipped partial — verify fulfillment consistency before confirming.` : "Reliability is trending up and partial shipments are not a concern."}`;
      if (dir === "down")
        return `On-time delivery declined by ${fmtDelta} across recent orders. Treat this supplier as higher risk for time-sensitive replenishment until performance stabilizes.`;
      return `On-time performance held steady at ~${last}% across recent orders. Reliability looks consistent — safe choice when delivery certainty matters.`;
    }
    if (tab === "fill") {
      if (dir === "up")
        return `Fill rate improved by ${fmtDelta} across recent orders. Order completeness is trending in the right direction.`;
      if (dir === "down")
        return `Fill rate dropped by ${fmtDelta} across recent orders. ${partials} partial shipment${partials === 1 ? "" : "s"} in the last ${orders.length} orders — expect possible shortfalls on this PO.`;
      return `Fill rate held near ${last}% across recent orders. ${partials === 0 ? "Orders are arriving complete." : `${partials} of the last ${orders.length} were partial — minor but worth noting.`}`;
    }
    if (tab === "lead") {
      if (dir === "up")
        return `Lead times trending longer (now ~${last} days vs. ${first} initially). Build extra buffer if this PO is time-sensitive.`;
      if (dir === "down")
        return `Lead times improving — now ~${last} days vs. ${first} earlier. Supplier is delivering faster on recent orders.`;
      return `Lead time has held near ${last} days across recent orders. Predictable scheduling.`;
    }
    // cost
    if (dir === "up")
      return `Unit cost rose ${fmtDelta} over recent orders (${fmtUSD2(first)} → ${fmtUSD2(last)}). Confirm pricing on this PO and watch for further increases.`;
    if (dir === "down")
      return `Unit cost declined ${fmtDelta} over recent orders (${fmtUSD2(first)} → ${fmtUSD2(last)}). Favorable pricing trend.`;
    return `Unit cost has been stable near ${fmtUSD2(last)} across recent orders. Pricing is predictable.`;
  })();

  const [showAllOrders, setShowAllOrders] = useState(false);
  const RECENT_LIMIT = 5;
  const recentReversed = useMemo(() => orders.slice().reverse(), [orders]);
  const visibleOrders = showAllOrders ? recentReversed : recentReversed.slice(0, RECENT_LIMIT);
  const hiddenCount = recentReversed.length - visibleOrders.length;

  return (
    <div
      className={`rounded-lg border bg-surface p-4 ${isTop ? "border-border border-t-[2px] border-t-primary/40" : "border-border"} flex flex-col`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="text-sm font-semibold text-foreground">{s.name}</div>
            {isTop && <Badge tone="primary">Recommended</Badge>}
          </div>
          <div className="text-xs text-muted-foreground inline-flex items-center gap-1 mt-0.5">
            {s.trend === "improving" && (
              <>
                <TrendingUp className="h-3 w-3 text-success/80" />
                <span className="text-success/85">Improving</span>
              </>
            )}
            {s.trend === "declining" && (
              <>
                <TrendingDown className="h-3 w-3 text-danger/80" />
                <span className="text-danger/85">Declining</span>
              </>
            )}
            {s.trend === "stable" && (
              <>
                <Minus className="h-3 w-3" />
                <span>Stable</span>
              </>
            )}
            <span className="mx-1">·</span>
            <span>{orders.length} recent orders</span>
            <span className="mx-1">·</span>
            <span>Last {lastOrder}</span>
          </div>
        </div>
        <Stat label="Historical Spend" value={fmtUSD(s.historicalSpend)} />
      </div>

      <div className="mt-3 grid grid-cols-4 gap-3 border-t border-border pt-3">
        <Stat label="OTD" value={`${otd}%`} />
        <Stat label="Fill" value={`${avgFill}%`} />
        <Stat label="Lead" value={`${s.leadTimeDays} d`} />
        <Stat label="Partials" value={`${partials}/${orders.length}`} />
      </div>

      <div className="mt-3 rounded-md border border-border bg-surface-muted/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Recent Performance Trend
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-surface p-0.5">
            {TREND_TABS.map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  className={[
                    "px-2 py-1 rounded-[5px] text-[11px] font-medium transition-colors whitespace-nowrap",
                    active ? "bg-primary/[0.08] text-primary" : "text-muted-foreground hover:text-foreground",
                  ].join(" ")}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-2">
          <div className="text-sm font-semibold text-foreground">
            {TREND_TABS.find((t) => t.key === tab)?.label} Trend
          </div>
          <div className="text-[11px] text-muted-foreground tabular-nums">
            <span>{fmt(first)}</span>
            <span className="mx-1.5">→</span>
            <span className="text-foreground font-medium">{fmt(last)}</span>
            {dir === "up" && (
              <span className={tab === "cost" || tab === "lead" ? "ml-1.5 text-danger/80" : "ml-1.5 text-success/80"}>
                ▲
              </span>
            )}
            {dir === "down" && (
              <span className={tab === "cost" || tab === "lead" ? "ml-1.5 text-success/80" : "ml-1.5 text-danger/80"}>
                ▼
              </span>
            )}
          </div>
        </div>

        <div className="mt-2 rounded-md border border-border bg-surface px-2 pt-2 pb-1">
          <TrendChart
            values={series}
            format={fmt}
            xLabels={orders.map((o) => o.date.slice(5))}
            clamp={tab === "otd" || tab === "fill" ? { min: 0, max: 100, tightenWhenAbove: 80 } : undefined}
          />
        </div>

        <div className="mt-2.5 border-t border-border pt-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Manager Insight
          </div>
          <p className="mt-1 text-xs text-foreground leading-relaxed">{insight}</p>
        </div>
      </div>

      <div className="mt-3 flex-1">
        <div className="flex items-center justify-between mb-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Recent Orders{" "}
            {recentReversed.length > RECENT_LIMIT && !showAllOrders && (
              <span className="ml-1 normal-case tracking-normal font-normal text-muted-foreground/80">
                (latest {RECENT_LIMIT} of {recentReversed.length})
              </span>
            )}
          </div>
          {recentReversed.length > RECENT_LIMIT && (
            <button
              type="button"
              onClick={() => setShowAllOrders((v) => !v)}
              className="text-[11px] font-medium text-primary hover:underline"
            >
              {showAllOrders ? "Show fewer" : `Show all ${recentReversed.length}`}
            </button>
          )}
        </div>
        <ul className="space-y-1 text-xs">
          {visibleOrders.map((o, i) => (
            <li key={i} className="flex justify-between text-muted-foreground">
              <span>
                {o.date} · {o.qty} units
              </span>
              <span className="tabular-nums">
                <span className={o.onTime ? "text-success/85" : "text-danger/85"}>{o.onTime ? "On-time" : "Late"}</span>
                <span className="mx-2">·</span>
                {o.fillRate}% fill
                <span className="mx-2">·</span>
                {fmtUSD2(o.unitCost)}
              </span>
            </li>
          ))}
        </ul>
        {hiddenCount > 0 && (
          <p className="mt-1.5 text-[11px] text-muted-foreground/80">
            {hiddenCount} earlier order{hiddenCount === 1 ? "" : "s"} hidden — expand to review the full history.
          </p>
        )}
      </div>
    </div>
  );
}

function VendorAnalysisPage() {
  const navigate = useNavigate();
  const { data: products } = useSuspenseQuery(productsQuery);
  const {
    selectedProductId,
    setProduct,
    selectedPriority,
    setPriority,
    customWeights,
    setCustomWeights,
    rankingGenerated,
    setRankingGenerated,
    setSupplier,
    setN8nRecommendedSupplierId,
  } = useProcurement();

  const product = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  // Show all products, sorted with the most urgent (highest stockout risk,
  // lowest weeks of supply) at the top so the buyer sees what to source next.
  const demoProducts = useMemo(() => {
    const riskRank = { high: 0, medium: 1, low: 2 } as const;
    return [...products].sort((a, b) => {
      const ra = riskRank[getRisk(a)];
      const rb = riskRank[getRisk(b)];
      if (ra !== rb) return ra - rb;
      return weeksOfSupply(a) - weeksOfSupply(b);
    });
  }, [products]);

  // Webhook state
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [api, setApi] = useState<WebhookResponse | null>(null);

  // Clear API response only when the product changes — switching sourcing
  // priority or moving custom sliders is a pending change that only "applies"
  // on the next Generate Vendor Ranking click.
  useEffect(() => {
    setApi(null);
    setApiError(null);
  }, [selectedProductId]);

  // Auto-select Urgent Replenishment whenever the selected product has High
  // stockout risk, based on the live inventory data (weeks of supply < 2).
  useEffect(() => {
    if (!product) return;
    if (getRisk(product) === "high") setPriority("urgent");
  }, [product, setPriority]);

  const weights: Weights = selectedPriority === "custom" ? customWeights : PRIORITY_WEIGHTS[selectedPriority];

  // Snapshot of the weights/profile actually applied to the Score Breakdown.
  // Updated only when handleGenerate runs, so changing the priority cards or
  // sliders does not silently re-rank vendors mid-review.
  const [appliedProfile, setAppliedProfile] = useState<PriorityKey>(selectedPriority);
  const [appliedWeights, setAppliedWeights] = useState<Weights>(weights);

  const weightsAreDirty = useMemo(() => {
    if (appliedProfile !== selectedPriority) return true;
    return (["cost", "speed", "reliability", "terms"] as const).some(
      (k) => Math.round(weights[k]) !== Math.round(appliedWeights[k]),
    );
  }, [appliedProfile, selectedPriority, weights, appliedWeights]);

  const effectiveWeights: Weights = useMemo(() => {
    // Prefer per-row weights returned by n8n on the top-ranked supplier
    // (PriceWeight / SpeedWeight / ReliabilityWeight / PaymentTermsWeight).
    // These may arrive as fractions (0..1) or percentages (0..100).
    const top = api?.rankedSuppliers?.[0];
    if (top) {
      const cost = firstNum(top.PriceWeight, top.priceWeight);
      const speed = firstNum(top.SpeedWeight, top.speedWeight);
      const reliability = firstNum(top.ReliabilityWeight, top.reliabilityWeight);
      const terms = firstNum(top.PaymentTermsWeight, top.paymentTermsWeight);
      if (cost !== undefined || speed !== undefined || reliability !== undefined || terms !== undefined) {
        const vals = [cost, speed, reliability, terms].filter((v): v is number => v !== undefined);
        const sum = vals.reduce((a, b) => a + b, 0);
        const scale = sum > 0 && sum <= 1.5 ? 100 : 1;
        return {
          cost: Math.round((cost ?? 0) * scale),
          speed: Math.round((speed ?? 0) * scale),
          reliability: Math.round((reliability ?? 0) * scale),
          terms: Math.round((terms ?? 0) * scale),
        };
      }
    }
    const fromApi = normalizeScoringWeights(api?.scoringWeights ?? undefined);
    return fromApi ?? weights;
  }, [api, weights]);

  const localRanked = useMemo(() => (product ? scoreSuppliers(product.suppliers, weights) : []), [product, weights]);

  // Build the ranked list using composite scores derived from the CSV's raw
  // PriceScore/SpeedScore/ReliabilityScore/PaymentTermsScore multiplied by the
  // applied sourcing-priority weights (snapshotted at the last Generate
  // Vendor Ranking click). DynamicOverallVendorScore from n8n is ignored —
  // it uses stockout-risk weights, not the selected profile.
  const ranked: RankedRow[] = useMemo(() => {
    if (!product) return [];
    const localByKey = new Map(localRanked.map((r) => [r.supplier.id, r]));
    const scoreFor = (id: string) => compositeFromCSV(id, appliedWeights);
    const mapped: RankedRow[] = [];
    if (!api?.rankedSuppliers?.length) {
      localRanked.forEach((r, i) => mapped.push(fromLocal(r, i + 1, scoreFor(r.supplier.id))));
    } else {
      const used = new Set<string>();
      api.rankedSuppliers.forEach((item, i) => {
        const local = matchSupplier(product, item);
        if (!local || used.has(local.id)) return;
        used.add(local.id);
        const row = fromApi(product, item, i + 1, scoreFor(local.id), localByKey.get(local.id)?.breakdown);
        if (row) mapped.push(row);
      });
      localRanked.forEach((r) => {
        if (!used.has(r.supplier.id)) mapped.push(fromLocal(r, mapped.length + 1, scoreFor(r.supplier.id)));
      });
    }
    // Re-rank by composite score so the displayed Sourcing Score order is
    // always consistent with the score formula. Deterministic tiebreaker:
    // higher ReliabilityScore wins, then lower landed cost — guarantees a
    // stable #1 across renders when scores tie after rounding.
    mapped.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ar = getVendorScoresByKey(a.supplier.id)?.reliabilityScore ?? 0;
      const br = getVendorScoresByKey(b.supplier.id)?.reliabilityScore ?? 0;
      if (br !== ar) return br - ar;
      return a.supplier.landedCost - b.supplier.landedCost;
    });
    mapped.forEach((r, i) => {
      r.rank = i + 1;
    });
    return mapped;
  }, [product, api, localRanked, appliedWeights]);

  const showRanking = rankingGenerated && product;
  // Unified reveal: scores, breakdown, and recommendation only appear once the
  // recommendation pipeline is no longer running. For demo products this is
  // instant (no loading state). For non-demo products this waits for the n8n
  // webhook to resolve (or fail), so everything appears at the same moment.
  const revealRanking = showRanking && !loading;
  // Always use the highest composite-scored vendor as #1. The n8n API can
  // still generate the recommendation narrative, but must never override
  // which supplier is displayed as Recommended / top-ranked.
  const top: RankedRow | null = revealRanking ? (ranked[0] ?? null) : null;
  const runnerUp = revealRanking && top ? (ranked[1] ?? null) : null;

  // Recommended-supplier display fields — prefer API values, fall back to top
  // row / product. Treat 0 as missing for qty/cost so n8n placeholder zeros
  // never override real CSV-derived values.
  const reco = api?.recommendedSupplier;
  const recoDisplay =
    top && product
      ? (() => {
          const landedUnitCost = firstPos(reco?.landedUnitCost, reco?.AvgLandedUnitCost) ?? top.landedUnitCost;
          const suggestedQty = firstPos(reco?.suggestedOrderQuantity) ?? product.suggestedOrderQty;
          const estimatedTotal = firstPos(reco?.estimatedTotalCost) ?? +(landedUnitCost * suggestedQty).toFixed(2);
          return {
            name: pickName(reco ?? {}) ?? top.supplier.name,
            score: top.score,
            landedUnitCost,
            leadTime: firstPos(reco?.averageLeadTime, reco?.leadTimeDays, reco?.AvgLeadTimeDays) ?? top.leadTimeDays,
            suggestedQty,
            estimatedTotal,
            selectedPriority:
              typeof reco?.selectedSourcingPriority === "string"
                ? reco.selectedSourcingPriority
                : PRIORITY_LABEL[selectedPriority],
            confidenceLabel: typeof reco?.confidenceLevel === "string" ? reco.confidenceLevel : null,
            scoreGap: firstNum(reco?.scoreGap),
          };
        })()
      : null;
  const localGap = top && runnerUp ? +(top.score - runnerUp.score).toFixed(1) : 0;
  const gap = localGap;
  const confidence = recoDisplay?.confidenceLabel
    ? { label: recoDisplay.confidenceLabel, tone: "info" as const }
    : confidenceFor(gap);

  const lowestCost = product ? [...product.suppliers].sort((a, b) => a.landedCost - b.landedCost)[0] : null;
  const fastest = product ? [...product.suppliers].sort((a, b) => a.leadTimeDays - b.leadTimeDays)[0] : null;
  const estReplenish =
    recoDisplay?.estimatedTotal ?? (top && product ? top.landedUnitCost * product.suggestedOrderQty : 0);

  // True when the selected product genuinely needs reordering. Drives the
  // sanitizer that strips contradictory "no replenishment required" / "qty = 0"
  // sentences sometimes returned by the AI.
  const needsReplenishment =
    !!product &&
    (product.onHand <= product.reorderPoint ||
      getRisk(product) === "high" ||
      weeksOfSupply(product) < 2 ||
      product.suggestedOrderQty > 0);

  // Frontend safeguard: AI-generated text occasionally contradicts the
  // recommended-supplier card (wrong Net X, slightly off $ total, mismatched
  // confidence label). This cleaner runs the existing sanitizer, then swaps
  // those few values to match what the user actually sees in the card.
  const cleanAIText = (text: string | undefined): string | undefined => {
    const sanitized = sanitizeReplenishmentText(text, needsReplenishment);
    if (!sanitized) return sanitized;

    let out = sanitized;

    const recoKey = reco ? pickKey(reco) : undefined;
    const recoName = pickName(reco ?? {})
      ?.trim()
      .toLowerCase();
    const displayedRecoName = recoDisplay?.name?.trim().toLowerCase();

    const recoMatch = ranked.find((row) => {
      if (recoKey && row.supplier.id === recoKey) return true;
      if (recoName && row.supplier.name.trim().toLowerCase() === recoName) return true;
      if (displayedRecoName && row.supplier.name.trim().toLowerCase() === displayedRecoName) return true;
      return false;
    });

    const termsLabel = top?.paymentTermsLabel ?? recoMatch?.paymentTermsLabel ?? pickPaymentTermsLabel(reco);

    if (termsLabel && /^Net\s+\d+/i.test(termsLabel)) {
      out = out.replace(/\bPayment terms are\s+Net\s*\d+\b/gi, `Payment terms are ${termsLabel}`);
      out = out.replace(/\bNet\s*\d+\b/gi, termsLabel);
    }

    if (estReplenish > 0) {
      out = out.replace(/\$\s?([\d,]+(?:\.\d+)?)/g, (m, n) => {
        const val = parseFloat(String(n).replace(/,/g, ""));
        if (!Number.isFinite(val) || val <= 0) return m;

        const diff = Math.abs(val - estReplenish) / estReplenish;
        return diff > 0 && diff <= 0.25 ? fmtUSD(estReplenish) : m;
      });
    }

    if (confidence?.label) {
      out = out.replace(/\b(high|medium|moderate|strong|low|weak)\s+confidence\b/gi, confidence.label.toLowerCase());
    }

    return out;
  };

  // Single source of truth for every "final recommendation" surface on this
  // page. Always prefer n8n values, fall back to top-ranked / product values,
  // and never let a 0 placeholder override a real CSV-derived quantity.
  const finalRecommendation =
    product && top
      ? {
          product,
          supplier: api?.recommendedSupplier ?? null,
          rankedSuppliers: api?.rankedSuppliers ?? [],
          suggestedOrderQuantity: recoDisplay?.suggestedQty ?? product.suggestedOrderQty,
          landedUnitCost: recoDisplay?.landedUnitCost ?? top.supplier.landedCost,
          estimatedTotalCost: estReplenish,
          sourcingPriority: recoDisplay?.selectedPriority ?? PRIORITY_LABEL[selectedPriority],
          recommendationRationale: cleanAIText(api?.recommendationRationale),
          tradeoffSummary: cleanAIText(api?.tradeoffSummary),
          decisionConsiderations: (api?.decisionConsiderations ?? [])
            .map((c) => {
              const { title, body } = considerationText(c);
              return {
                title,
                body: cleanAIText(body) ?? "",
              };
            })
            .filter((c) => c.body.trim().length > 0),
          whyNotOtherSuppliers: api?.whyNotOtherSuppliers ?? [],
          managerInsight: cleanAIText(api?.managerInsight),
        }
      : null;

  const handleGenerate = async () => {
    if (!product || loading) return;
    // Step 1-3: snapshot the currently-selected weights so the Score Breakdown
    // re-ranks immediately, before the API call resolves.
    setAppliedProfile(selectedPriority);
    setAppliedWeights({ ...weights });
    setRankingGenerated(true);
    setApiError(null);

    setLoading(true);

    const payload = buildWebhookPayload(product, selectedPriority, customWeights);

    try {
      const data = (await rankVendorsFn({ data: { payload } })) as WebhookResponse | WebhookResponse[];
      const responseBody: WebhookResponse = Array.isArray(data) ? (data[0] ?? {}) : data;
      setApi(responseBody);
      // Resolve the supplier the user will see as "top" on this page.
      // Priority: n8n recommendedSupplier → n8n rankedSuppliers[0] → local CSV top.
      const recoSup = matchSupplier(product, responseBody.recommendedSupplier);
      const firstRanked = responseBody.rankedSuppliers?.[0]
        ? matchSupplier(product, responseBody.rankedSuppliers[0])
        : undefined;
      const chosen = recoSup ?? firstRanked ?? localRanked[0]?.supplier;
      if (chosen) setSupplier(chosen.id);
      // Treat the supplier the manager just saw as "Recommended" on this page
      // as the latest n8n recommendation — even if n8n's response shape forced
      // us to fall back to the local top-ranked supplier. The key signal is
      // that Generate Vendor Ranking ran successfully.
      setN8nRecommendedSupplierId(chosen?.id ?? null);
    } catch {
      setApi(null);
      setApiError("Unable to generate vendor ranking. Showing default recommendation.");
      if (localRanked[0]) setSupplier(localRanked[0].supplier.id);
      setN8nRecommendedSupplierId(null);
    } finally {
      setRankingGenerated(true);
      setLoading(false);
    }
  };

  return (
    <div className="px-6 lg:px-10 py-8 max-w-[1400px] mx-auto">
      <PageHeader
        breadcrumb="Procurement"
        workflowStep={{ current: 2, total: 3, label: "Supplier Evaluation" }}
        title="Vendor Analysis"
        subtitle="Compare approved suppliers, weight what matters for this purchase, and generate an explainable sourcing recommendation."
        meta={
          product ? (
            <span className="inline-flex items-center gap-2">
              <Badge tone="neutral">{product.name}</Badge>
              <Badge
                tone={getRisk(product) === "high" ? "danger" : getRisk(product) === "medium" ? "warning" : "success"}
              >
                {getRisk(product) === "high"
                  ? "High Stockout Risk"
                  : getRisk(product) === "medium"
                    ? "Medium Stockout Risk"
                    : "Stock Healthy"}
              </Badge>
            </span>
          ) : (
            <Badge tone="info">Awaiting Product Selection</Badge>
          )
        }
        actions={
          <Link to="/inventory" className={buttonClass({ variant: "secondary" })}>
            <ArrowLeft className="h-4 w-4" /> Back to Inventory
          </Link>
        }
      />

      {/* Product selector */}
      <div className="mt-8">
        <SectionCard
          title="Select Product for Review"
          description="Pick the SKU you want to source. Suppliers, history, and the recommendation below all update for the selected product."
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Product (sorted by urgency)
              </label>
              <select
                value={selectedProductId ?? ""}
                onChange={(e) => setProduct(e.target.value)}
                className="h-10 min-w-[420px] rounded-md border border-input bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
              >
                <option value="" disabled>
                  Select a product to analyze…
                </option>
                {demoProducts.map((p) => {
                  const risk = getRisk(p);
                  const tag = risk === "high" ? "🔴 High risk" : risk === "medium" ? "🟡 Medium" : "🟢 Low";
                  return (
                    <option key={p.id} value={p.id}>
                      {tag} · {p.name} — {p.size} ({weeksOfSupply(p)}w supply)
                    </option>
                  );
                })}
              </select>
            </div>
            {!product && (
              <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5" /> Tip: open this page from Inventory using “Review Suppliers”.
              </span>
            )}
          </div>
        </SectionCard>
      </div>

      {!product ? (
        <div className="mt-8 rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center">
          <PackageSearch className="mx-auto h-8 w-8 text-muted-foreground" />
          <h3 className="mt-3 text-base font-semibold text-foreground">No Product Selected</h3>
          <p className="mt-1 text-sm text-muted-foreground">Select a product above to begin supplier analysis.</p>
          <div className="mt-5 inline-flex">
            <Link to="/inventory" className={buttonClass({ variant: "secondary" })}>
              <ArrowLeft className="h-4 w-4" /> Return to Inventory
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Product Replenishment Summary */}
          <div className="mt-8">
            <SectionHeader
              title="Product Replenishment Summary"
              description="Inventory position and recommended order quantity for the selected product. Use this as the baseline before comparing suppliers."
            />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-1 rounded-lg bg-surface border border-border border-t-[2px] border-t-primary/40 p-5">
                <Badge tone="primary">Product in Review</Badge>
                <h3 className="mt-2 text-lg font-semibold text-foreground tracking-tight">{product.name}</h3>
                <p className="text-xs text-muted-foreground">
                  {product.size} · {product.category}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <Stat label="On Hand" value={`${product.onHand} units`} />
                  <Stat label="Reorder Point" value={`${product.reorderPoint} units`} />
                  <Stat label="Weeks of Supply" value={`${weeksOfSupply(product)}`} />
                  <Stat label="Weekly Demand" value={`${product.weeklyDemand} units`} />
                </div>
              </div>
              <div className="lg:col-span-2 grid grid-cols-2 md:grid-cols-3 gap-3">
                <KpiCard
                  label="Stockout Risk"
                  value={getRisk(product) === "high" ? "High" : getRisk(product) === "medium" ? "Medium" : "Low"}
                  hint={`${weeksOfSupply(product)} weeks of supply on hand`}
                  accent={
                    getRisk(product) === "high" ? "danger" : getRisk(product) === "medium" ? "warning" : "success"
                  }
                />
                <KpiCard
                  label="Inventory Position"
                  value={
                    getStatus(product) === "reorder"
                      ? "Below Reorder"
                      : getStatus(product) === "watch"
                        ? "Approaching"
                        : "Healthy"
                  }
                  hint="vs. reorder point"
                />
                <KpiCard
                  label="Suggested Order Quantity"
                  value={`${recoDisplay?.suggestedQty ?? product.suggestedOrderQty}`}
                  hint="Units recommended"
                />
                <KpiCard
                  label="Estimated Replenishment Cost"
                  value={top ? fmtUSD(estReplenish) : "—"}
                  hint={
                    top
                      ? `Based on ${recoDisplay?.suggestedQty ?? product.suggestedOrderQty} units at ${fmtUSD2(recoDisplay?.landedUnitCost ?? top.supplier.landedCost)} per unit`
                      : "Pending supplier ranking"
                  }
                />
                <KpiCard
                  label="Supplier Options"
                  value={`${product.suppliers.length}`}
                  hint="Approved suppliers available"
                />
                <KpiCard
                  label="Decision Status"
                  value={showRanking ? "Ranking Generated" : "Supplier Review Required"}
                  hint={showRanking ? PRIORITY_LABEL[selectedPriority] : "Run supplier ranking"}
                  accent={showRanking ? "success" : "warning"}
                />
              </div>
            </div>
          </div>

          <div className="h-10" />

          <SectionHeader
            title="Decision Summary"
            description="Set the sourcing priority, compare approved suppliers side by side, then review how each supplier scores under the chosen weights."
          />

          {/* Sourcing priority */}
          <SectionCard
            title="Sourcing Priority"
            description="Choose how cost, speed, reliability, and payment terms should be weighted when ranking suppliers for this purchase."
            actions={
              <Button variant="primary" onClick={handleGenerate} disabled={loading}>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {loading ? "Generating vendor ranking…" : "Generate Vendor Ranking"}
              </Button>
            }
          >
            {rankingGenerated && weightsAreDirty && (
              <div className="mb-4 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-900 dark:text-amber-200">
                <span className="mt-0.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500" />
                <span>
                  Sourcing priority changed — click <span className="font-semibold">Generate Vendor Ranking</span> to
                  apply the new weights.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {PRIORITIES.map((k) => {
                const active = selectedPriority === k;
                const w = k === "custom" ? customWeights : PRIORITY_WEIGHTS[k];
                return (
                  <button
                    key={k}
                    onClick={() => setPriority(k)}
                    className={[
                      "text-left rounded-lg border p-4 transition-colors",
                      active
                        ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                        : "border-border bg-surface hover:border-primary/40 hover:bg-muted/40",
                    ].join(" ")}
                  >
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-semibold text-foreground">{PRIORITY_LABEL[k]}</div>
                      {active && <CheckCircle2 className="h-4 w-4 text-primary" />}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground leading-snug">{PRIORITY_DESC[k]}</p>
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] text-muted-foreground tabular-nums">
                      <span>Cost {w.cost}</span>
                      <span>·</span>
                      <span>Speed {w.speed}</span>
                      <span>·</span>
                      <span>Reliability {w.reliability}</span>
                      <span>·</span>
                      <span>Terms {w.terms}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedPriority === "custom" && (
              <div className="mt-5 rounded-md border border-border bg-surface-muted/50 p-4">
                <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground mb-3">
                  Custom Scoring Weights
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  {(["cost", "speed", "reliability", "terms"] as const).map((k) => (
                    <div key={k}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="capitalize text-foreground font-medium">{k}</span>
                        <span className="tabular-nums text-muted-foreground">{Math.round(customWeights[k])}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(customWeights[k])}
                        onChange={(e) => {
                          const newVal = Math.max(0, Math.min(100, Number(e.target.value)));
                          const others = (["cost", "speed", "reliability", "terms"] as const).filter((x) => x !== k);
                          const remaining = 100 - newVal;
                          const otherSum = others.reduce((acc, x) => acc + customWeights[x], 0);
                          const next: Weights = { ...customWeights, [k]: newVal };
                          if (otherSum > 0) {
                            others.forEach((x) => {
                              next[x] = (customWeights[x] / otherSum) * remaining;
                            });
                          } else {
                            // All others were 0 — split remaining equally.
                            others.forEach((x) => {
                              next[x] = remaining / others.length;
                            });
                          }
                          setCustomWeights(next);
                        }}
                        className="w-full accent-[var(--primary)]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </SectionCard>

          {(loading || apiError || api) && (
            <div className="mt-6">
              {loading && (
                <div className="rounded-md border border-border bg-surface px-4 py-3 text-sm text-foreground inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  Analyzing suppliers and generating recommendation…
                </div>
              )}
              {!loading && apiError && (
                <div className="rounded-md border border-border bg-surface border-l-[2px] border-l-warning/60 px-4 py-3 text-sm text-foreground flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 text-warning-foreground/80" />
                  <span>Recommendation could not be generated — scores are available below.</span>
                </div>
              )}
              {!loading && !apiError && api && (
                <div className="rounded-md border border-border bg-surface border-l-[2px] border-l-success/60 px-4 py-3 text-sm text-foreground inline-flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-success/80" />
                  Vendor ranking generated. Review the recommendation below — final approval stays with you.
                </div>
              )}
            </div>
          )}

          <div className="h-10" />

          {/* Supplier comparison */}
          <SectionCard
            title="Supplier Performance Comparison"
            description={
              showRanking
                ? `Approved suppliers ranked under the ${PRIORITY_LABEL[selectedPriority]} weighting. Lower rank number = stronger fit for this purchase.`
                : "Side-by-side view of every approved supplier — landed cost, lead time, reliability, terms, and historical spend. Generate a ranking to score them."
            }
          >
            <div className="overflow-x-auto -mx-5">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground border-y border-border bg-surface-muted/50">
                    <th className="text-left font-semibold px-5 py-2.5 w-10">Rank</th>
                    <th className="text-left font-semibold px-3 py-2.5">Supplier</th>
                    <th className="text-right font-semibold px-3 py-2.5">Landed Cost</th>
                    <th className="text-right font-semibold px-3 py-2.5">Lead Time</th>
                    <th className="text-right font-semibold px-3 py-2.5">Lead Consist.</th>
                    <th className="text-right font-semibold px-3 py-2.5">On-Time</th>
                    <th className="text-right font-semibold px-3 py-2.5">Fill Rate</th>
                    <th className="text-left font-semibold px-3 py-2.5">Terms</th>
                    <th className="text-right font-semibold px-3 py-2.5">Hist. Spend</th>
                    <th className="text-right font-semibold px-5 py-2.5">Sourcing Score</th>
                  </tr>
                </thead>
                <tbody>
                  {(revealRanking
                    ? ranked
                    : product.suppliers.map((s) => ({
                        supplier: s,
                        score: 0,
                        breakdown: { cost: 0, speed: 0, reliability: 0, terms: 0 },
                      }))
                  ).map((row, idx) => {
                    const s = row.supplier;
                    const isTop = revealRanking && idx === 0;
                    return (
                      <tr
                        key={s.id}
                        className={`border-b border-border last:border-0 ${isTop ? "bg-primary/[0.03] border-l-[2px] border-l-primary/60" : "hover:bg-surface-muted/40"}`}
                      >
                        <td className="px-5 py-3 font-semibold tabular-nums text-muted-foreground">
                          {revealRanking ? `#${idx + 1}` : "—"}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-foreground">{s.name}</span>
                            {isTop && <Badge tone="primary">Recommended</Badge>}
                          </div>
                          <div className="text-xs text-muted-foreground inline-flex items-center gap-1 mt-0.5">
                            {s.trend === "improving" && <TrendingUp className="h-3 w-3 text-success/80" />}
                            {s.trend === "declining" && <TrendingDown className="h-3 w-3 text-danger/80" />}
                            {s.trend === "stable" && <Minus className="h-3 w-3" />}
                            Trend: {trendLabel(s.trend)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{fmtUSD2(s.landedCost)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{s.leadTimeDays} d</td>
                        <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                          {s.leadTimeConsistency}%
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{s.onTimeDelivery}%</td>
                        <td className="px-3 py-3 text-right tabular-nums">{s.fillRate}%</td>
                        <td className="px-3 py-3">
                          <span className="text-muted-foreground">{s.paymentTerms}</span>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                          {fmtUSD(s.historicalSpend)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          {revealRanking && !weightsAreDirty ? (
                            <div className="inline-flex items-center gap-2">
                              <div className="w-16 h-1.5 rounded-full bg-muted overflow-hidden">
                                <div className="h-full bg-primary/80" style={{ width: `${row.score}%` }} />
                              </div>
                              <span className="font-semibold tabular-nums">{row.score.toFixed(1)}</span>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Detailed order history and supplier trends appear in the Purchase History section below.
            </p>
          </SectionCard>

          {revealRanking && top && (
            <>
              {(() => {
                // Dimension scores come from vendor-scorecard.ts (fixed).
                // Weighted total is recomputed using the active sourcing
                // priority weights, then vendors are re-ranked by that total.
                type Row = { supplier: (typeof ranked)[number]["supplier"]; sc: VendorScorecardRow; total: number };
                const pct = {
                  cost: Math.round(appliedWeights.cost),
                  speed: Math.round(appliedWeights.speed),
                  reliability: Math.round(appliedWeights.reliability),
                  terms: Math.round(appliedWeights.terms),
                };
                const wFrac = {
                  cost: appliedWeights.cost / 100,
                  speed: appliedWeights.speed / 100,
                  reliability: appliedWeights.reliability / 100,
                  terms: appliedWeights.terms / 100,
                };
                const computeTotal = (sc: VendorScorecardRow) =>
                  Math.round(
                    (sc.priceScore * wFrac.cost +
                      sc.speedScore * wFrac.speed +
                      sc.reliabilityScore * wFrac.reliability +
                      sc.paymentTermsScore * wFrac.terms) *
                      10,
                  ) / 10;

                const scored: Row[] = ranked
                  .map((r) => {
                    const sc = getVendorScoresByKey(r.supplier.id);
                    return sc ? { supplier: r.supplier, sc, total: computeTotal(sc) } : null;
                  })
                  .filter((x): x is Row => x !== null)
                  .sort((a, b) => {
                    if (b.total !== a.total) return b.total - a.total;
                    if (b.sc.reliabilityScore !== a.sc.reliabilityScore)
                      return b.sc.reliabilityScore - a.sc.reliabilityScore;
                    return a.supplier.landedCost - b.supplier.landedCost;
                  });

                if (!scored.length) return null;

                const dims = [
                  { key: "priceScore" as const, label: "Cost", color: "bg-chart-1" },
                  { key: "speedScore" as const, label: "Speed", color: "bg-chart-2" },
                  { key: "reliabilityScore" as const, label: "Reliability", color: "bg-chart-3" },
                  { key: "paymentTermsScore" as const, label: "Terms", color: "bg-chart-5" },
                ];
                const profileLabel = PRIORITY_LABEL[appliedProfile];
                const fmt = (v: number) => v.toFixed(1);

                return (
                  <>
                    <div className="h-10" />

                    {/* Score Breakdown */}
                    <SectionCard
                      title="Score Breakdown"
                      description="How each supplier scored across the four weighted factors. Longer bars indicate stronger performance on that factor."
                    >
                      <div className="space-y-2.5">
                        {scored.map(({ supplier, sc, total }) => (
                          <div key={supplier.id}>
                            <div className="flex justify-between text-xs mb-1">
                              <span className="font-medium text-foreground truncate pr-2">{supplier.name}</span>
                              <span className="tabular-nums text-foreground font-semibold">
                                {total.toFixed(1)}
                                <span className="text-muted-foreground font-normal"> / 100</span>
                              </span>
                            </div>
                            <div className="flex gap-1 h-4">
                              {dims.map((d) => {
                                const v = Math.max(0, Math.min(100, sc[d.key]));
                                return (
                                  <div
                                    key={d.key}
                                    className="flex-1 rounded-sm bg-muted/60 overflow-hidden relative"
                                    title={`${d.label}: ${fmt(sc[d.key])}`}
                                  >
                                    <div className={`${d.color} h-full opacity-60`} style={{ width: `${v}%` }} />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1.5 text-[11px] text-muted-foreground">
                          {dims.map((d) => (
                            <span key={d.key} className="inline-flex items-center gap-1.5">
                              <span className={`h-2 w-2 rounded-sm ${d.color} opacity-60`} /> {d.label}
                            </span>
                          ))}
                        </div>
                      </div>
                    </SectionCard>

                    <div className="h-4" />

                    {/* Score Breakdown — Detail View */}
                    <SectionCard
                      title="Score Breakdown — Detail View"
                      description={`Per-dimension scores from the vendor scorecard feeding the weighted total under ${profileLabel} (Cost ${pct.cost}%, Speed ${pct.speed}%, Reliability ${pct.reliability}%, Terms ${pct.terms}%).`}
                    >
                      <div className="overflow-x-auto -mx-5">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground border-y border-border bg-surface-muted/50">
                              <th className="text-left font-semibold px-5 py-2.5">Supplier</th>
                              {dims.map((d) => (
                                <th key={d.key} className="text-right font-semibold px-3 py-2.5">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className={`h-2 w-2 rounded-sm ${d.color} opacity-60`} />
                                    {d.label} Score
                                  </span>
                                </th>
                              ))}
                              <th className="text-right font-semibold px-5 py-2.5">Weighted Total</th>
                            </tr>
                          </thead>
                          <tbody>
                            {scored.map(({ supplier, sc, total }, idx) => {
                              const isTop = idx === 0;
                              return (
                                <tr
                                  key={supplier.id}
                                  className={`border-b border-border last:border-0 ${isTop ? "bg-primary/[0.03] border-l-[2px] border-l-primary/60" : "hover:bg-surface-muted/40"}`}
                                >
                                  <td className="px-5 py-3">
                                    <div className="flex items-center gap-2">
                                      <span className="font-medium text-foreground">{supplier.name}</span>
                                      {isTop && <Badge tone="primary">Recommended</Badge>}
                                    </div>
                                    <div className="text-[11px] text-muted-foreground mt-0.5">
                                      {total.toFixed(1)} = ({fmt(sc.priceScore)} × {pct.cost}%) + ({fmt(sc.speedScore)}{" "}
                                      × {pct.speed}%) + ({fmt(sc.reliabilityScore)} × {pct.reliability}%) + (
                                      {fmt(sc.paymentTermsScore)} × {pct.terms}%)
                                    </div>
                                  </td>
                                  {dims.map((d) => (
                                    <td key={d.key} className="px-3 py-3 text-right tabular-nums">
                                      {fmt(sc[d.key])}
                                    </td>
                                  ))}
                                  <td className="px-5 py-3 text-right font-semibold tabular-nums">
                                    {total.toFixed(1)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </SectionCard>
                  </>
                );
              })()}

              <div className="h-10" />

              {/* Sourcing Recommendation */}
              <SectionHeader
                title="Sourcing Recommendation"
                description="Top-ranked approved supplier under the selected sourcing priority — with score, confidence, rationale, and tradeoffs to weigh before approving."
              />

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 relative">
                <div className="lg:col-span-2 rounded-lg bg-surface border border-border border-t-[2px] border-t-primary/40 p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <Badge tone="primary">Recommended Supplier</Badge>
                      <h3 className="mt-2 text-xl font-semibold text-foreground tracking-tight">{top.supplier.name}</h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Selected priority:{" "}
                        <span className="text-foreground font-medium">{PRIORITY_LABEL[selectedPriority]}</span>
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Sourcing Score
                      </div>
                      <div className="text-3xl font-semibold text-primary tabular-nums leading-tight">
                        {top.score.toFixed(1)}
                        <span className="text-base text-muted-foreground"> / 100</span>
                      </div>
                      <div className="mt-1">
                        <Badge tone={confidence.tone}>{confidence.label}</Badge>
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-1 tabular-nums">
                        Gap vs. next best: {gap} pts
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 grid grid-cols-2 md:grid-cols-4 gap-4 border-t border-border pt-4">
                    <Stat
                      label="Suggested Order"
                      value={`${recoDisplay?.suggestedQty ?? product.suggestedOrderQty} units`}
                    />
                    <Stat
                      label="Landed Unit Cost"
                      value={fmtUSD2(recoDisplay?.landedUnitCost ?? top.supplier.landedCost)}
                    />
                    <Stat
                      label="Estimated Total"
                      value={fmtUSD(recoDisplay?.estimatedTotal ?? top.supplier.landedCost * product.suggestedOrderQty)}
                    />
                    <Stat label="Avg. Lead Time" value={`${recoDisplay?.leadTime ?? top.supplier.leadTimeDays} days`} />
                  </div>

                  <div className="mt-5 rounded-md bg-surface-muted/60 border border-border p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Recommendation Rationale
                    </div>
                    {cleanAIText(api?.recommendationRationale) ? (
                      <p className="mt-1.5 text-sm text-foreground leading-relaxed whitespace-pre-line">
                        {cleanAIText(api?.recommendationRationale)}
                      </p>
                    ) : (
                      (() => {
                        const totalOrders = top.supplier.recentOrders.length;
                        const partialOrders = top.supplier.recentOrders.filter((o) => o.fillRate < 100).length;
                        const partialCaveat =
                          partialOrders >= Math.max(2, Math.ceil(totalOrders * 0.4))
                            ? ` However, ${partialOrders} of the last ${totalOrders} orders were partial shipments, so fulfillment consistency should be reviewed before approving the purchase order.`
                            : "";
                        return (
                          <p className="mt-1.5 text-sm text-foreground leading-relaxed">
                            <strong>{top.supplier.name}</strong> is recommended because it has the highest balanced
                            score under the {PRIORITY_LABEL[selectedPriority]} priority, with{" "}
                            {top.supplier.onTimeDelivery}% on-time delivery, a {top.supplier.fillRate}% fill rate, and a{" "}
                            {top.supplier.leadTimeDays}-day average lead time at a competitive{" "}
                            {fmtUSD2(top.supplier.landedCost)} landed unit cost.
                            {runnerUp && (
                              <>
                                {" "}
                                The score gap over <strong>{runnerUp.supplier.name}</strong> is{" "}
                                <span className="tabular-nums">{gap}</span> points — a {confidence.label.toLowerCase()}.
                              </>
                            )}
                            {partialCaveat}
                          </p>
                        );
                      })()
                    )}
                  </div>

                  {(api?.tradeoffSummary || runnerUp) && (
                    <div className="mt-3 rounded-md bg-surface-muted/40 border border-border p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Tradeoff Summary
                      </div>
                      {cleanAIText(api?.tradeoffSummary) ? (
                        <p className="mt-1.5 text-sm text-foreground leading-relaxed whitespace-pre-line">
                          {cleanAIText(api?.tradeoffSummary)}
                        </p>
                      ) : runnerUp ? (
                        <p className="mt-1.5 text-sm text-foreground leading-relaxed">
                          {top.supplier.landedCost > runnerUp.supplier.landedCost ? (
                            <>
                              Choosing {top.supplier.name} accepts a{" "}
                              {fmtUSD2(top.supplier.landedCost - runnerUp.supplier.landedCost)} higher unit cost than{" "}
                              {runnerUp.supplier.name} in exchange for stronger delivery performance — appropriate when
                              reducing stockout risk matters more than minimum unit price.
                            </>
                          ) : top.supplier.leadTimeDays > runnerUp.supplier.leadTimeDays ? (
                            <>
                              Choosing {top.supplier.name} accepts a slightly longer lead time than{" "}
                              {runnerUp.supplier.name} in exchange for better landed cost or reliability across recent
                              orders.
                            </>
                          ) : (
                            <>
                              {top.supplier.name} leads across the weighted criteria with no material tradeoff against{" "}
                              {runnerUp.supplier.name}.
                            </>
                          )}
                        </p>
                      ) : null}
                    </div>
                  )}

                  <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-4">
                    <Button
                      variant="primary"
                      onClick={() => {
                        // Re-sync both store values to the visible top supplier
                        // so Purchase Orders never compares against a stale id.
                        if (api?.recommendedSupplier || api?.rankedSuppliers?.length) {
                          setN8nRecommendedSupplierId(top.supplier.id);
                        }
                        setSupplier(top.supplier.id);
                        navigate({ to: "/purchase-orders" });
                      }}
                    >
                      Prepare Purchase Order Draft <ArrowRight className="h-4 w-4" />
                    </Button>
                    <Link to="/inventory" className={buttonClass({ variant: "secondary" })}>
                      Back to Inventory
                    </Link>
                  </div>
                </div>

                {/* Decision Considerations */}
                <div className="rounded-lg bg-surface border border-border p-6">
                  <div className="text-sm font-semibold text-foreground">Decision Considerations</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Key reasons behind this ranking and the risks to watch before approving.
                  </p>

                  <div className="mt-4 space-y-3">
                    {false ? (
                      (api?.decisionConsiderations ?? [])
                        .map((c) => {
                          const { title, body } = considerationText(c);
                          return { title, body: cleanAIText(body) ?? "" };
                        })
                        .filter((c) => c.body.trim().length > 0)
                        .map(({ title, body }, i) => (
                          <div
                            key={i}
                            className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-primary/50 px-3 py-2.5"
                          >
                            {title && (
                              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                                {title}
                              </div>
                            )}
                            <p className={`text-sm text-foreground ${title ? "mt-0.5" : ""} whitespace-pre-line`}>
                              {body}
                            </p>
                          </div>
                        ))
                    ) : (
                      <>
                        <div className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-success/50 px-3 py-2.5">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                            Why this supplier won
                          </div>
                          <p className="mt-0.5 text-sm text-foreground">
                            {fastest && fastest.id === top.supplier.id
                              ? `Fastest lead time among approved suppliers at ${top.supplier.leadTimeDays} days, with ${top.supplier.onTimeDelivery}% on-time delivery.`
                              : `Strongest combined performance for ${PRIORITY_LABEL[selectedPriority]}: ${top.supplier.onTimeDelivery}% OTD, ${top.supplier.fillRate}% fill, and ${top.supplier.leadTimeDays}-day lead time.`}
                          </p>
                        </div>
                        <div className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-primary/50 px-3 py-2.5">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                            Payment and cost
                          </div>
                          <p className="mt-0.5 text-sm text-foreground">
                            Payment terms are {top.paymentTermsLabel} and estimated total cost is{" "}
                            {fmtUSD2(estReplenish)}.
                          </p>
                        </div>
                        {runnerUp && (
                          <div className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-primary/50 px-3 py-2.5">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                              Key tradeoff
                            </div>
                            <p className="mt-0.5 text-sm text-foreground">
                              {lowestCost && top.supplier.id !== lowestCost.id
                                ? `Higher unit cost (${fmtUSD2(top.supplier.landedCost - lowestCost.landedCost)} above ${lowestCost.name}) accepted for stronger delivery performance.`
                                : `Top supplier leads across the weighted criteria with no material cost tradeoff.`}
                            </p>
                          </div>
                        )}
                        {runnerUp && (
                          <div className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-border px-3 py-2.5">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                              Why the runner-up ranked lower
                            </div>
                            <p className="mt-0.5 text-sm text-foreground">
                              {runnerUp.supplier.name} scored {runnerUp.score.toFixed(1)} —{" "}
                              {runnerUp.supplier.leadTimeDays > top.supplier.leadTimeDays
                                ? `longer ${runnerUp.supplier.leadTimeDays}-day lead time`
                                : runnerUp.supplier.onTimeDelivery < top.supplier.onTimeDelivery
                                  ? `weaker on-time performance at ${runnerUp.supplier.onTimeDelivery}%`
                                  : `lower combined performance across weighted factors`}
                              .
                            </p>
                          </div>
                        )}
                        <div className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-warning/50 px-3 py-2.5">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                            Risk or watchout
                          </div>
                          <p className="mt-0.5 text-sm text-foreground">
                            {(() => {
                              const totalOrders = top.supplier.recentOrders.length;
                              const partialOrders = top.supplier.recentOrders.filter((o) => o.fillRate < 100).length;
                              if (top.supplier.trend === "declining") {
                                return `Recent performance trend is declining — monitor next order closely.`;
                              }
                              if (partialOrders >= Math.max(2, Math.ceil(totalOrders * 0.4))) {
                                return `Review fulfillment consistency: ${partialOrders} of the last ${totalOrders} orders were partial shipments, even though on-time delivery (${top.supplier.onTimeDelivery}%) and fill rate (${top.supplier.fillRate}%) remained strong.`;
                              }
                              if (top.supplier.partialShipmentRate < 95) {
                                return `Complete shipment rate below 95% — confirm full-quantity fulfillment with the supplier before transmittal.`;
                              }
                              return `No material risk flags. Confirm delivery window with supplier before transmittal.`;
                            })()}
                          </p>
                        </div>
                        {finalRecommendation && (
                          <div className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-info/50 px-3 py-2.5">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                              Replenishment plan
                            </div>
                            <p className="mt-0.5 text-sm text-foreground">
                              Confirm {top.supplier.name} can fulfill the recommended{" "}
                              {finalRecommendation.suggestedOrderQuantity}-unit order within the{" "}
                              {top.supplier.leadTimeDays}-day average lead time, and validate the estimated
                              replenishment cost of approximately {fmtUSD(finalRecommendation.estimatedTotalCost)}{" "}
                              before preparing the purchase order draft.
                            </p>
                          </div>
                        )}
                      </>
                    )}
                    <div className="rounded-md bg-surface-muted/40 border border-border border-l-[2px] border-l-info/50 px-3 py-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Manager Insight
                      </div>
                      <p className="mt-0.5 text-sm text-foreground whitespace-pre-line">
                        {cleanAIText(api?.managerInsight) ||
                          (() => {
                            const totalOrders = top.supplier.recentOrders.length;
                            const partialOrders = top.supplier.recentOrders.filter((o) => o.fillRate < 100).length;
                            const partialCaveat =
                              partialOrders >= Math.max(2, Math.ceil(totalOrders * 0.4))
                                ? ` and frequent partial shipments (${partialOrders} of the last ${totalOrders} orders)`
                                : "";
                            const statusPhrase =
                              getStatus(product) === "reorder"
                                ? "below its reorder point"
                                : "approaching its reorder point";
                            return `This product is ${statusPhrase} with ${weeksOfSupply(product)} weeks of supply remaining, so replenishment is needed. ${top.supplier.name} is the top-ranked supplier under the ${PRIORITY_LABEL[selectedPriority]} priority, but the close ${gap}-point score gap${runnerUp ? ` versus ${runnerUp.supplier.name}` : ""}${partialCaveat} should be reviewed before preparing the purchase order draft.`;
                          })()}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 pt-4 border-t border-border">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      {PRIORITY_LABEL[appliedProfile]} Weights
                    </div>
                    {(() => {
                      const total =
                        appliedWeights.cost + appliedWeights.speed + appliedWeights.reliability + appliedWeights.terms;
                      const pct = (n: number) => (total > 0 ? `${Math.round((n / total) * 100)}%` : "—");
                      const rows: { label: string; value: string }[] = [
                        { label: "Cost", value: pct(appliedWeights.cost) },
                        { label: "Speed", value: pct(appliedWeights.speed) },
                        { label: "Reliability", value: pct(appliedWeights.reliability) },
                        { label: "Payment Terms", value: pct(appliedWeights.terms) },
                      ];
                      return (
                        <>
                          <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
                            {rows.map((r) => (
                              <li key={r.label} className="flex items-center justify-between">
                                <span className="text-muted-foreground">{r.label}</span>
                                <span className="text-foreground font-medium tabular-nums">{r.value}</span>
                              </li>
                            ))}
                          </ul>
                          {api?.scoringWeights && (
                            <p className="mt-2 text-[11px] text-muted-foreground">
                              Weights supplied by the vendor-ranking service.
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              <div className="h-10" />

              {/* Why Not the Others */}

              {ranked.length > 1 && (
                <>
                  <SectionCard
                    title="Why Not the Other Suppliers?"
                    description="A short explanation of where each alternative fell behind — useful when justifying the recommendation or considering an override."
                  >
                    <ul className="divide-y divide-border">
                      {ranked.slice(1).map((r) => {
                        const s = r.supplier;
                        const t = top.supplier;
                        const apiEntry = api?.whyNotOtherSuppliers
                          ?.map(whyNotText)
                          .find(
                            (w) =>
                              (w.key && w.key === s.id) ||
                              (w.name && w.name.toLowerCase().trim() === s.name.toLowerCase().trim()),
                          );
                        let body: string;
                        if (apiEntry?.body) {
                          body = apiEntry.body;
                        } else {
                          const reasons: string[] = [];
                          if (s.landedCost < t.landedCost) reasons.push(`lower landed cost (${fmtUSD2(s.landedCost)})`);
                          if (s.landedCost > t.landedCost)
                            reasons.push(`higher landed cost (${fmtUSD2(s.landedCost)})`);
                          if (s.leadTimeDays > t.leadTimeDays) reasons.push(`longer ${s.leadTimeDays}-day lead time`);
                          if (s.onTimeDelivery < t.onTimeDelivery)
                            reasons.push(`weaker on-time delivery at ${s.onTimeDelivery}%`);
                          if (s.fillRate < t.fillRate) reasons.push(`lower fill rate at ${s.fillRate}%`);
                          if (s.partialShipmentRate < t.partialShipmentRate)
                            reasons.push(`lower complete shipment rate at ${s.partialShipmentRate}%`);
                          const summary = reasons.length
                            ? reasons.slice(0, 3).join(", ")
                            : "narrowly lower combined score across weighted factors";
                          body = `Ranked behind ${t.name} due to ${summary}.`;
                        }
                        return (
                          <li key={s.id} className="py-3 flex items-start gap-3">
                            <span className="mt-0.5 inline-flex items-center justify-center h-5 w-5 rounded-full bg-surface-muted border border-border text-[11px] font-semibold tabular-nums text-muted-foreground">
                              {ranked.findIndex((x) => x.supplier.id === s.id) + 1}
                            </span>
                            <div className="flex-1">
                              <div className="text-sm font-medium text-foreground">{s.name}</div>
                              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed whitespace-pre-line">
                                {body}
                              </p>
                            </div>
                            <span className="text-xs tabular-nums text-muted-foreground whitespace-nowrap pt-0.5">
                              {r.score.toFixed(1)} / 100
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </SectionCard>
                  <div className="h-10" />
                </>
              )}

              {/* Purchase History by Supplier */}
              <SectionCard
                title="Purchase History by Supplier"
                description="Recent order performance for every approved supplier — on-time delivery, fill rate, price variance, and trend direction. Use this as the evidence layer behind the ranking."
              >
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {ranked.map((r) => (
                    <SupplierHistoryCard key={r.supplier.id} s={r.supplier} isTop={r.supplier.id === top.supplier.id} />
                  ))}
                </div>
              </SectionCard>

              <div className="h-10" />

              {/* Next Step */}
              <SectionHeader
                title="Next Step"
                description="Move the recommended supplier into a purchase order draft. The manager retains full authority to adjust or override before transmittal."
              />
              <div className="rounded-lg border border-border bg-surface px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-foreground">Prepare Purchase Order Draft</div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Carries the selected supplier, suggested quantity, and sourcing priority into the Purchase Orders
                    workspace.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link to="/inventory" className={buttonClass({ variant: "secondary" })}>
                    Back to Inventory
                  </Link>
                  <Button
                    variant="primary"
                    onClick={() => {
                      if (api?.recommendedSupplier || api?.rankedSuppliers?.length) {
                        setN8nRecommendedSupplierId(top.supplier.id);
                      }
                      setSupplier(top.supplier.id);
                      navigate({ to: "/purchase-orders" });
                    }}
                  >
                    Prepare Purchase Order Draft <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
