import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState, useEffect } from "react";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import {
  PRIORITY_WEIGHTS, PRIORITY_LABEL,
  fmtUSD, fmtUSD2, useProcurement,
  type PriorityKey, type Weights, type Supplier,
} from "@/lib/procurement-data";
import { getVendorScoresByKey } from "@/lib/vendor-scorecard";
import { getProductsFn } from "@/lib/procurement.functions";
import { PageHeader, Badge, SectionCard, SectionHeader, Stat, Button, Alert, buttonClass } from "@/components/procurement-ui";
import { FileText, CheckCircle2, AlertCircle, ArrowLeft, PackageOpen, ClipboardList } from "lucide-react";

// Mirrors compositeFromCSV() in vendor-analysis.tsx so PO ranking stays in
// lockstep with Vendor Analysis: raw CSV scores × active profile weights.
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

function rankSuppliers(suppliers: Supplier[], w: Weights): Array<{ supplier: Supplier; score: number }> {
  return suppliers
    .map((s) => ({ supplier: s, score: compositeFromCSV(s.id, w) ?? 0 }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      // Deterministic tiebreaker: higher ReliabilityScore, then lower landed cost.
      const ar = getVendorScoresByKey(a.supplier.id)?.reliabilityScore ?? 0;
      const br = getVendorScoresByKey(b.supplier.id)?.reliabilityScore ?? 0;
      if (br !== ar) return br - ar;
      return a.supplier.landedCost - b.supplier.landedCost;
    });
}

const productsQuery = queryOptions({
  queryKey: ["products"],
  queryFn: () => getProductsFn(),
});

export const Route = createFileRoute("/purchase-orders")({
  head: () => ({
    meta: [
      { title: "Purchase Orders · Pacific Spirits Co." },
      { name: "description", content: "Convert supplier recommendations into purchase order drafts with full override controls." },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(productsQuery),
  component: PurchaseOrdersPage,
});

const OVERRIDE_REASONS = [
  "Supply disruption",
  "Supplier relationship preference",
  "Temporary promotion",
  "Contract requirement",
  "Other business context",
];

function PurchaseOrdersPage() {
  const { data: products } = useSuspenseQuery(productsQuery);
  const { selectedProductId, selectedSupplierId, selectedPriority, customWeights, setSupplier, n8nRecommendedSupplierId } = useProcurement();
  const product = useMemo(() => products.find(p => p.id === selectedProductId) ?? null, [products, selectedProductId]);

  const priority: PriorityKey = selectedPriority;
  // Active profile weights — same source as Vendor Analysis.
  const weights: Weights = priority === "custom" ? customWeights : PRIORITY_WEIGHTS[priority];
  // Rank by CSV raw scores × active weights — identical to Vendor Analysis.
  const ranked = useMemo(
    () => (product ? rankSuppliers(product.suppliers, weights) : []),
    [product, weights],
  );
  // Recommended vendor mirrors Vendor Analysis: always ranked[0] for the
  // active profile. n8n's narrative no longer overrides ranking on either page.
  const recommended = ranked[0]?.supplier ?? null;

  const supplier = useMemo(() => {
    if (!product) return null;
    return product.suppliers.find(s => s.id === selectedSupplierId) ?? recommended;
  }, [product, selectedSupplierId, recommended]);

  const [qty, setQty] = useState(product?.suggestedOrderQty ?? 0);
  const [notes, setNotes] = useState("");
  const [overrideReason, setOverrideReason] = useState<string>("");
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => { setQty(product?.suggestedOrderQty ?? 0); setConfirmed(false); }, [product?.id]);

  if (!product) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-[1400px] mx-auto">
        <PageHeader
          breadcrumb="Procurement"
          workflowStep={{ current: 3, total: 3, label: "Purchase Order Preparation" }}
          title="Purchase Orders"
          subtitle="Convert a supplier recommendation into a purchase order draft, document any overrides, and capture it for approval."
          meta={<Badge tone="info"><PackageOpen className="h-3 w-3" /> No Draft Selected</Badge>}
          actions={
            <Link to="/inventory" className={buttonClass({ variant: "primary" })}>
              <ClipboardList className="h-4 w-4" /> Open Inventory
            </Link>
          }
        />

        <div className="mt-8 rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground" />
          <h3 className="mt-3 text-base font-semibold text-foreground">No Purchase Order Draft Started</h3>
          <p className="mt-1 text-sm text-muted-foreground max-w-md mx-auto">
            Start from Inventory to identify a product that needs replenishment, then complete Vendor Analysis to generate a recommendation.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <Link to="/inventory" className={buttonClass({ variant: "primary" })}>Open Inventory</Link>
            <Link to="/vendor-analysis" className={buttonClass({ variant: "secondary" })}>Go to Vendor Analysis</Link>
          </div>
        </div>
      </div>
    );
  }

  const sup = supplier!;
  // Override detection: only flag a manager override when the chosen supplier
  // differs from the LATEST recommendation source-of-truth. That source is
  // (1) the n8n recommended supplier persisted from Vendor Analysis, falling
  // back to (2) the local CSV recommendation when n8n hasn't run / failed.
  const isOverride = !!recommended && sup.id !== recommended.id;
  const overrideOk = !isOverride || overrideReason.length > 0;
  const recommendationSource: "Vendor Ranking Service" | "System Recommendation" | "Manager Override" =
    isOverride
      ? "Manager Override"
      : n8nRecommendedSupplierId
        ? "Vendor Ranking Service"
        : "System Recommendation";
  const total = qty * sup.landedCost;
  const eta = new Date(Date.now() + sup.leadTimeDays * 86400000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  const poNumber = `PO-${new Date().getFullYear()}-${product.id.toUpperCase()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;

  // Temporary diagnostics for cross-page recommendation consistency.
  if (typeof window !== "undefined") {
    console.log("[PO] latest n8n recommended supplier id:", n8nRecommendedSupplierId);
    console.log("[PO] resolved recommended supplier:", recommended?.id, recommended?.name);
    console.log("[PO] selected supplier:", sup.id, sup.name);
    console.log("[PO] is manager override:", isOverride);
    console.log("[PO] recommendation source:", recommendationSource);
  }

  return (
    <div className="px-6 lg:px-10 py-8 max-w-[1400px] mx-auto">
      <PageHeader
        breadcrumb="Procurement"
        workflowStep={{ current: 3, total: 3, label: "Purchase Order Preparation" }}
        title="Purchase Orders"
        subtitle="Confirm the supplier, quantity, and any override reason, then capture the draft for approval. No order is transmitted to the supplier."
        meta={
          <span className="inline-flex items-center gap-2">
            <Badge tone="success"><CheckCircle2 className="h-3 w-3" /> Draft Ready</Badge>
            <span className="text-xs text-muted-foreground">{product.name}</span>
          </span>
        }
        actions={
          <Link to="/vendor-analysis" className={buttonClass({ variant: "secondary" })}>
            <ArrowLeft className="h-4 w-4" /> Back to Vendor Analysis
          </Link>
        }
      />


      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 mt-8">
        {/* Form */}
        <div className="lg:col-span-2 space-y-6">
          <SectionCard title="Purchase Order Details" description="Confirm the product, supplier, quantity, and notes that will appear on the draft.">
            <div className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Product</label>
                <div className="mt-1 rounded-md border border-border bg-surface-muted/40 px-3 py-2 text-sm">
                  <div className="font-medium text-foreground">{product.name}</div>
                  <div className="text-xs text-muted-foreground">{product.size} · {product.category}</div>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Supplier Selection</label>

                <select
                  value={sup.id}
                  onChange={(e) => { setSupplier(e.target.value); setConfirmed(false); }}
                  className="mt-1 h-10 w-full rounded-md border border-input bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
                >
                  {ranked.map(r => (
                    <option key={r.supplier.id} value={r.supplier.id}>
                      {r.supplier.name}{recommended?.id === r.supplier.id ? "  ★ Recommended" : ""}
                    </option>
                  ))}
                </select>
                {recommended && sup.id === recommended.id ? (
                  <p className="mt-1.5 text-xs text-success/85 inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" /> Using the recommended supplier for {PRIORITY_LABEL[priority]}.</p>
                ) : (
                  <p className="mt-1.5 text-xs text-warning-foreground/80 inline-flex items-center gap-1"><AlertCircle className="h-3.5 w-3.5" /> Recommended supplier overridden — document the reason below.</p>
                )}
              </div>

              {isOverride && (
                <div className="rounded-md border border-border border-l-[2px] border-l-warning/50 bg-surface p-3">
                  <div className="text-xs font-semibold text-foreground">Supplier Override Reason <span className="text-danger/80">*</span></div>
                  <p className="text-xs text-muted-foreground mt-0.5">Provide business context for selecting a supplier other than the recommended option.</p>
                  <select
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    className="mt-2 h-10 w-full rounded-md border border-input bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
                  >
                    <option value="">Select a reason…</option>
                    {OVERRIDE_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Order Quantity</label>
                <div className="mt-1 flex gap-2">
                  <input
                    type="number" min={0} value={qty}
                    onChange={(e) => { setQty(Math.max(0, Number(e.target.value))); setConfirmed(false); }}
                    className="h-10 w-full rounded-md border border-input bg-surface px-3 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-ring/40"
                  />
                  <Button size="sm" variant="secondary" onClick={() => setQty(product.suggestedOrderQty)}>
                    Use {product.suggestedOrderQty}
                  </Button>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">Suggested order quantity: {product.suggestedOrderQty} units.</p>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Notes (optional)</label>
                <textarea
                  value={notes} onChange={(e) => setNotes(e.target.value)} rows={3}
                  placeholder="Special handling, delivery window, allocation notes…"
                  className="mt-1 w-full rounded-md border border-input bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
                />
              </div>
            </div>
          </SectionCard>
        </div>

        {/* Preview */}
        <div className="lg:col-span-3">
          <SectionHeader title="Purchase Order Preview" description="Live preview of the draft as it will be captured for approval. Update the form on the left and this preview updates instantly." />
          <div className="rounded-lg bg-surface border border-border overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-6 py-4 bg-surface-muted/40">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Purchase Order Draft</div>
                <div className="text-base font-semibold text-foreground tabular-nums">{poNumber}</div>
              </div>
              <Badge tone={confirmed ? "success" : "info"}>{confirmed ? "Draft Confirmed" : "Live Preview"}</Badge>
            </div>

            <div className="px-6 py-5 grid grid-cols-2 gap-x-6 gap-y-5 border-b border-border">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Issued By</div>
                <div className="mt-0.5 text-sm font-semibold text-foreground">Pacific Spirits Co.</div>
                <div className="text-xs text-muted-foreground">Purchasing · West Region</div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Supplier</div>
                <div className="mt-0.5 text-sm font-semibold text-foreground">{sup.name}</div>
                <div className="text-xs text-muted-foreground">Terms: {sup.paymentTerms}</div>
              </div>
              <Stat label="Expected Delivery" value={eta} hint={`${sup.leadTimeDays}-day lead time`} />
              <Stat label="Recommendation Source" value={recommendationSource} hint={PRIORITY_LABEL[priority]} />
            </div>

            <div className="px-6 py-5">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                    <th className="text-left font-medium py-2">Product</th>
                    <th className="text-right font-medium py-2">Quantity</th>
                    <th className="text-right font-medium py-2">Landed Unit</th>
                    <th className="text-right font-medium py-2">Line Total</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border">
                    <td className="py-3">
                      <div className="font-medium text-foreground">{product.name}</div>
                      <div className="text-xs text-muted-foreground">{product.size} · {product.category}</div>
                    </td>
                    <td className="text-right tabular-nums py-3">{qty}</td>
                    <td className="text-right tabular-nums py-3">{fmtUSD2(sup.landedCost)}</td>
                    <td className="text-right tabular-nums py-3 font-semibold">{fmtUSD2(total)}</td>
                  </tr>
                </tbody>
              </table>

              <div className="mt-4 flex justify-end">
                <div className="w-72 space-y-1.5 text-sm">
                  <div className="flex justify-between text-muted-foreground"><span>Subtotal</span><span className="tabular-nums">{fmtUSD2(total)}</span></div>
                  <div className="flex justify-between text-muted-foreground"><span>Freight (incl. in landed)</span><span className="tabular-nums">$0.00</span></div>
                  <div className="flex justify-between border-t border-border pt-1.5 text-foreground font-semibold"><span>Estimated Total</span><span className="tabular-nums">{fmtUSD(total)}</span></div>
                </div>
              </div>
            </div>

            {(notes || overrideReason) && (
              <div className="px-6 py-4 border-t border-border bg-surface-muted/30 space-y-2">
                {overrideReason && (
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Override Reason</div>
                    <div className="text-sm text-foreground">{overrideReason}</div>
                  </div>
                )}
                {notes && (
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Notes</div>
                    <div className="text-sm text-foreground whitespace-pre-wrap">{notes}</div>
                  </div>
                )}
              </div>
            )}

            <div className="px-6 py-4 border-t border-border bg-surface-muted/30">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Final Review</div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground max-w-md">
                  Confirming captures this draft for downstream approval. No order is transmitted to the supplier — the manager retains final authority.
                </p>
                <Button
                  variant="primary"
                  onClick={() => setConfirmed(true)}
                  disabled={!overrideOk || qty <= 0 || confirmed}
                >
                  <CheckCircle2 className="h-4 w-4" /> {confirmed ? "Draft Confirmed" : "Confirm Purchase Order Draft"}
                </Button>
              </div>
            </div>

          </div>

          {confirmed && (
            <div className="mt-4">
              <Alert tone="success" icon={<CheckCircle2 className="h-4 w-4" />}>
                <p className="text-sm text-foreground"><strong>Draft {poNumber} captured.</strong> It is queued for approval workflow review. The manager retains final authority before transmittal.</p>
              </Alert>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
