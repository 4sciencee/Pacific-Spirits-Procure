// Mock data + selection store for Pacific Spirits Co.
import { create } from "zustand";

export type InventoryStatus = "reorder" | "watch" | "in_stock";
export type RiskLevel = "high" | "medium" | "low";

export interface Supplier {
  id: string;
  name: string;
  landedCost: number; // per unit
  leadTimeDays: number;
  onTimeDelivery: number; // 0-100
  fillRate: number; // 0-100
  paymentTerms: string;
  partialShipmentRate: number; // 0-100
  leadTimeConsistency: number; // 0-100 (higher = more consistent)
  historicalSpend: number;
  trend: "improving" | "stable" | "declining";
  recentOrders: { date: string; qty: number; onTime: boolean; fillRate: number; unitCost: number }[];
}

export interface Product {
  id: string;
  name: string;
  size: string;
  category: string;
  onHand: number;
  reorderPoint: number;
  weeklyDemand: number;
  suggestedOrderQty: number;
  suppliers: Supplier[];
  recommendedSupplierId?: string;
}


function weeksOfSupply(p: Product): number {
  return p.weeklyDemand === 0 ? 99 : +(p.onHand / p.weeklyDemand).toFixed(1);
}

export function getStatus(p: Product): InventoryStatus {
  if (p.onHand <= p.reorderPoint) return "reorder";
  if (p.onHand <= p.reorderPoint * 1.35) return "watch";
  return "in_stock";
}

export function getRisk(p: Product): RiskLevel {
  const w = weeksOfSupply(p);
  if (w < 2) return "high";
  if (w < 4) return "medium";
  return "low";
}

export { weeksOfSupply };

// ---- Catalog ----
// The product catalog is no longer bundled into the client. Load it via the
// `getProductsFn` server function in `procurement.functions.ts` (typically
// from a route loader) and pass the resulting `Product[]` into components.


// ---- Sourcing priorities + scoring ----
export type PriorityKey = "urgent" | "cost" | "balanced" | "custom";

export interface Weights {
  cost: number;
  speed: number;
  reliability: number;
  terms: number;
}

export const PRIORITY_WEIGHTS: Record<Exclude<PriorityKey, "custom">, Weights> = {
  urgent:   { cost: 15, speed: 35, reliability: 40, terms: 10 },
  cost:     { cost: 45, speed: 15, reliability: 25, terms: 15 },
  balanced: { cost: 25, speed: 25, reliability: 35, terms: 15 },
};

export const PRIORITY_LABEL: Record<PriorityKey, string> = {
  urgent: "Urgent Replenishment",
  cost: "Cost Control",
  balanced: "Balanced Evaluation",
  custom: "Custom Weights",
};

export const PRIORITY_DESC: Record<PriorityKey, string> = {
  urgent: "Prioritizes speed and reliability for stockout prevention.",
  cost: "Prioritizes landed cost; accepts longer lead times.",
  balanced: "Balances cost, speed, reliability, and payment terms.",
  custom: "Manually adjust scoring weights for this decision.",
};

export interface ScoredSupplier {
  supplier: Supplier;
  score: number;
  breakdown: { cost: number; speed: number; reliability: number; terms: number };
}

function termsScore(t: string): number {
  if (t.includes("45")) return 100;
  if (t.includes("30")) return 75;
  if (t.includes("15")) return 55;
  return 50;
}

export function scoreSuppliers(suppliers: Supplier[], w: Weights): ScoredSupplier[] {
  if (!suppliers.length) return [];
  const costs = suppliers.map(s => s.landedCost);
  const leads = suppliers.map(s => s.leadTimeDays);
  const minCost = Math.min(...costs), maxCost = Math.max(...costs);
  const minLead = Math.min(...leads), maxLead = Math.max(...leads);

  const norm = (v: number, lo: number, hi: number, invert = false) => {
    if (hi === lo) return 100;
    const x = ((v - lo) / (hi - lo)) * 100;
    return invert ? 100 - x : x;
  };
  const total = w.cost + w.speed + w.reliability + w.terms || 1;

  return suppliers
    .map((s) => {
      const cost = norm(s.landedCost, minCost, maxCost, true);
      const speed = norm(s.leadTimeDays, minLead, maxLead, true);
      const reliability = (s.onTimeDelivery * 0.5) + (s.fillRate * 0.35) + (s.leadTimeConsistency * 0.15);
      const terms = termsScore(s.paymentTerms);
      const score =
        (cost * w.cost + speed * w.speed + reliability * w.reliability + terms * w.terms) / total;
      return { supplier: s, score: +score.toFixed(1), breakdown: { cost: +cost.toFixed(0), speed: +speed.toFixed(0), reliability: +reliability.toFixed(0), terms } };
    })
    .sort((a, b) => b.score - a.score);
}

export function recommendedSupplierFor(p: Product): Supplier {
  // Prefer the explicit recommendation from the inventory CSV when present.
  if (p.recommendedSupplierId) {
    const match = p.suppliers.find((s) => s.id === p.recommendedSupplierId);
    if (match) return match;
  }
  const ranked = scoreSuppliers(p.suppliers, PRIORITY_WEIGHTS.balanced);
  return ranked[0]?.supplier ?? p.suppliers[0];
}



export function confidenceFor(gap: number): { label: string; tone: "success" | "warning" | "info" } {
  if (gap >= 8) return { label: "High confidence", tone: "success" };
  if (gap >= 3) return { label: "Moderate confidence", tone: "info" };
  return { label: "Close call — review tradeoffs", tone: "warning" };
}

// ---- Shared selection store across pages ----
interface ProcurementState {
  selectedProductId: string | null;
  selectedSupplierId: string | null;
  selectedPriority: PriorityKey;
  customWeights: Weights;
  rankingGenerated: boolean;
  // ID of the supplier the n8n vendor-ranking service recommended on the last
  // successful Generate Vendor Ranking call. Used by the Purchase Orders page
  // to detect overrides against the actual recommendation the manager saw,
  // not against the local CSV fallback.
  n8nRecommendedSupplierId: string | null;
  setProduct: (id: string) => void;
  setSupplier: (id: string | null) => void;
  setPriority: (p: PriorityKey) => void;
  setCustomWeights: (w: Weights) => void;
  setRankingGenerated: (b: boolean) => void;
  setN8nRecommendedSupplierId: (id: string | null) => void;
}

export const useProcurement = create<ProcurementState>((set) => ({
  selectedProductId: null,
  selectedSupplierId: null,
  selectedPriority: "balanced",
  customWeights: { cost: 25, speed: 25, reliability: 35, terms: 15 },
  rankingGenerated: false,
  n8nRecommendedSupplierId: null,
  setProduct: (id) => set({ selectedProductId: id, selectedSupplierId: null, rankingGenerated: false, n8nRecommendedSupplierId: null }),
  setSupplier: (id) => set({ selectedSupplierId: id }),
  // Switching sourcing priority is a "pending" change — the existing ranking
  // and recommendation stay visible until the user re-runs Generate Vendor
  // Ranking, at which point the page snapshots the new weights.
  setPriority: (p) => set({ selectedPriority: p }),
  // Custom weight slider changes are also pending until Generate runs.
  setCustomWeights: (w) => set({ customWeights: w }),


  setRankingGenerated: (b) => set({ rankingGenerated: b }),
  setN8nRecommendedSupplierId: (id) => set({ n8nRecommendedSupplierId: id }),
}));

export const fmtUSD = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const fmtUSD2 = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
