import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Search, Download, RefreshCw } from "lucide-react";
import {
  getRisk, getStatus, weeksOfSupply, recommendedSupplierFor,
  fmtUSD, useProcurement,
} from "@/lib/procurement-data";
import { getProductsFn } from "@/lib/procurement.functions";
import { PageHeader, KpiCard, Badge, SectionCard, SectionHeader, Button, Alert } from "@/components/procurement-ui";

const productsQuery = queryOptions({
  queryKey: ["products"],
  queryFn: () => getProductsFn(),
});

export const Route = createFileRoute("/inventory")({
  head: () => ({
    meta: [
      { title: "Inventory Overview · Pacific Spirits Co." },
      { name: "description", content: "Monitor product availability and identify replenishment needs across the Pacific Spirits Co. catalog." },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(productsQuery),
  component: InventoryPage,
});

type Filter = "all" | "reorder" | "watch" | "in_stock";

function statusBadge(s: ReturnType<typeof getStatus>) {
  if (s === "reorder") return <Badge tone="danger">Reorder Required</Badge>;
  if (s === "watch") return <Badge tone="warning">Low Stock Watch</Badge>;
  return <Badge tone="success">In Stock</Badge>;
}

function riskBadge(r: ReturnType<typeof getRisk>) {
  if (r === "high") return <Badge tone="danger">High Risk</Badge>;
  if (r === "medium") return <Badge tone="warning">Medium Risk</Badge>;
  return <Badge tone="success">Low Risk</Badge>;
}

function InventoryPage() {
  const navigate = useNavigate();
  const setProduct = useProcurement((s) => s.setProduct);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const { data: products } = useSuspenseQuery(productsQuery);

  const enriched = useMemo(() => products.map((p) => {
    const status = getStatus(p);
    const risk = getRisk(p);
    const rec = recommendedSupplierFor(p);
    const estCost = p.suggestedOrderQty * rec.landedCost;
    return { p, status, risk, rec, wos: weeksOfSupply(p), estCost };
  }), [products]);

  const filtered = enriched.filter(({ p, status }) => {
    if (filter !== "all" && status !== filter) return false;
    if (query && !p.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  const reorderCount = enriched.filter(e => e.status === "reorder").length;
  const watchCount = enriched.filter(e => e.status === "watch").length;
  const replenishCost = enriched.filter(e => e.status === "reorder").reduce((a, e) => a + e.estCost, 0);
  const critical = enriched.filter(e => e.wos < 1);

  const goReview = (id: string) => {
    setProduct(id);
    navigate({ to: "/vendor-analysis" });
  };

  const filters: { key: Filter; label: string; count?: number }[] = [
    { key: "all", label: "All Inventory", count: enriched.length },
    { key: "reorder", label: "Reorder Required", count: reorderCount },
    { key: "watch", label: "Low Stock Watch", count: watchCount },
    { key: "in_stock", label: "In Stock", count: enriched.filter(e => e.status === "in_stock").length },
  ];

  return (
    <div className="px-6 lg:px-10 py-8 max-w-[1400px] mx-auto">
      <PageHeader
        breadcrumb="Procurement"
        workflowStep={{ current: 1, total: 3, label: "Inventory Review" }}
        title="Inventory Overview"
        subtitle="Identify products that need replenishment and start a supplier review for items at risk of stockout."
        meta={<span className="text-xs text-muted-foreground inline-flex items-center gap-1.5"><RefreshCw className="h-3 w-3" /> Last updated: Today</span>}
        actions={
          <>
            <Badge tone={reorderCount > 0 ? "danger" : "success"}>{reorderCount} Reorder Required</Badge>
            <Button variant="secondary">
              <Download className="h-4 w-4" /> Export Report
            </Button>
          </>
        }
      />

      <div className="mt-8">
        <SectionHeader
          title="Replenishment Summary"
          description="At-a-glance view of the catalog: how many SKUs are below reorder point, on watch, and the estimated cost to replenish today."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard label="Products Monitored" value={products.length} hint="Active SKUs under review" />
          <KpiCard label="Reorder Required" value={reorderCount} hint="At or below reorder point" accent="danger" />
          <KpiCard label="Low Stock Watch" value={watchCount} hint="Approaching reorder threshold" accent="warning" />
          <KpiCard label="Estimated Replenishment Cost" value={fmtUSD(replenishCost)} hint="Based on recommended suppliers" accent="default" />
        </div>
      </div>


      {critical.length > 0 && (
        <div className="mt-6">
          <Alert
            tone="danger"
            icon={<AlertTriangle className="h-5 w-5" />}
            title="Critical Stockout Alert"
          >
            <p className="text-sm text-muted-foreground">
              {critical.length} product{critical.length > 1 ? "s have" : " has"} less than one week of supply on hand. Begin supplier review immediately.
            </p>
            <ul className="mt-3 divide-y divide-border/60 rounded-md border border-border bg-surface">
              {critical.map(({ p, wos }) => (
                <li key={p.id}>
                  <button
                    onClick={() => goReview(p.id)}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted/40 transition-colors"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-foreground truncate">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">{p.size} · {p.category}</span>
                    </span>
                    <span className="inline-flex items-center gap-2 text-xs text-danger/80 font-medium whitespace-nowrap">
                      {wos < 1 ? "<1 wk supply" : `${wos} wk supply`}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}

      <div className="mt-10">
        <SectionCard
          title="Inventory Replenishment Review"
          description="Review every SKU, filter by inventory status, and open a supplier review for items that need to be reordered."
          actions={
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search products"
                className="h-9 w-56 rounded-md border border-input bg-background pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>
          }
        >
          <div className="mb-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground mb-2">Inventory Status Filters</div>
            <div className="flex flex-wrap gap-1.5">
              {filters.map((f) => {
                const active = filter === f.key;
                return (
                  <button
                    key={f.key}
                    onClick={() => setFilter(f.key)}
                    className={[
                      "px-3 py-1.5 rounded-md text-xs font-medium border transition-colors",
                      active
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-surface border-border text-muted-foreground hover:text-foreground hover:bg-muted",
                    ].join(" ")}
                  >
                    {f.label}
                    {typeof f.count === "number" && (
                      <span className={`ml-1.5 ${active ? "opacity-80" : "opacity-60"}`}>· {f.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>



          <div className="overflow-x-auto -mx-5">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-muted-foreground border-y border-border bg-surface-muted/50">
                  <th className="text-left font-medium px-5 py-2.5">Product</th>
                  <th className="text-left font-medium px-3 py-2.5">Inventory Status</th>
                  <th className="text-right font-medium px-3 py-2.5">On Hand</th>
                  <th className="text-right font-medium px-3 py-2.5">Reorder Point</th>
                  <th className="text-right font-medium px-3 py-2.5">Weeks of Supply</th>
                  <th className="text-left font-medium px-3 py-2.5">Stock Risk</th>
                  <th className="text-left font-medium px-3 py-2.5">Recommended Supplier</th>
                  <th className="text-right font-medium px-3 py-2.5">Est. Cost</th>
                  <th className="text-right font-medium px-5 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(({ p, status, risk, rec, wos, estCost }) => (
                  <tr key={p.id} className="border-b border-border last:border-0 hover:bg-surface-muted/40">
                    <td className="px-5 py-3">
                      <div className="font-medium text-foreground">{p.name}</div>
                      <div className="text-xs text-muted-foreground">{p.size} · {p.category}</div>
                    </td>
                    <td className="px-3 py-3">{statusBadge(status)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{p.onHand}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{p.reorderPoint}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {wos < 99 ? `${wos}` : "—"}
                    </td>
                    <td className="px-3 py-3">{riskBadge(risk)}</td>
                    <td className="px-3 py-3">
                      <div className="text-sm text-foreground">{rec.name}</div>
                      <div className="text-xs text-muted-foreground">Lead {rec.leadTimeDays}d · {rec.onTimeDelivery}% OTD</div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{fmtUSD(estCost)}</td>
                    <td className="px-5 py-3 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => goReview(p.id)}
                        className="hover:bg-primary hover:text-primary-foreground hover:border-primary"
                      >
                        Review Suppliers <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={9} className="px-5 py-10 text-center text-sm text-muted-foreground">No products match the current filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
