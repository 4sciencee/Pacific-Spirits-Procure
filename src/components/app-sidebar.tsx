import { Link, useRouterState } from "@tanstack/react-router";
import { Boxes, BarChart3, FileText } from "lucide-react";
import logo from "@/assets/pacific-spirits-logo.png";

const items = [
  { title: "Inventory", url: "/inventory", icon: Boxes },
  { title: "Vendor Analysis", url: "/vendor-analysis", icon: BarChart3 },
  { title: "Purchase Orders", url: "/purchase-orders", icon: FileText },
];

export function AppSidebar() {
  const pathname = useRouterState({ select: (r) => r.location.pathname });

  return (
    <aside className="hidden md:flex md:w-64 shrink-0 flex-col bg-sidebar text-sidebar-foreground border-r border-sidebar-border">
      <div className="px-5 py-6 border-b border-sidebar-border">
        <Link to="/inventory" className="flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-sidebar-border/40 shadow-sm">
            <img
              src={logo}
              alt="Pacific Spirits Co. logo"
              className="h-10 w-10 object-contain"
            />
          </div>
          <div className="leading-tight min-w-0">
            <div className="text-sm font-semibold tracking-tight truncate">Pacific Spirits Co.</div>
            <div className="text-[10px] text-sidebar-foreground/60 uppercase tracking-[0.14em]">Procurement Suite</div>
          </div>
        </Link>
      </div>

      <nav className="flex-1 px-3 py-5">
        <div className="px-2 mb-2 text-[10px] font-semibold tracking-[0.14em] text-sidebar-foreground/50">
          PROCUREMENT
        </div>
        <ul className="space-y-0.5">
          {items.map((item) => {
            const active = pathname.startsWith(item.url);
            return (
              <li key={item.url}>
                <Link
                  to={item.url}
                  className={[
                    "group flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                    active
                      ? "bg-sidebar-accent text-sidebar-accent-foreground border-l-2 border-sidebar-primary pl-[10px]"
                      : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  ].join(" ")}
                >
                  <item.icon className="h-4 w-4 opacity-80" />
                  <span className="font-medium">{item.title}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="px-5 py-4 border-t border-sidebar-border">
        <div className="text-xs text-sidebar-foreground/60">Signed in as</div>
        <div className="text-sm font-medium">M. Castellano</div>
        <div className="text-[11px] text-sidebar-foreground/50">Purchasing Manager · West Region</div>
      </div>
    </aside>
  );
}
