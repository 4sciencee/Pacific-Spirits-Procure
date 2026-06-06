// Reusable presentation primitives for the procurement app.
import type { ReactNode } from "react";

export function PageHeader({
  breadcrumb,
  title,
  subtitle,
  actions,
  meta,
  workflowStep,
}: {
  breadcrumb?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  meta?: ReactNode;
  workflowStep?: { current: number; total: number; label: string };
}) {
  return (
    <div className="flex flex-col gap-1.5 pb-5 border-b border-border">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {breadcrumb ?? "Procurement"}
        </span>
        {workflowStep && (
          <>
            <span className="text-[11px] text-muted-foreground/60">/</span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-primary">
              <span className="inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-sm bg-primary/10 text-primary tabular-nums">
                {workflowStep.current}/{workflowStep.total}
              </span>
              {workflowStep.label}
            </span>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-[26px] font-bold text-foreground tracking-tight leading-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted-foreground max-w-2xl leading-relaxed">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {meta}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      </div>
    </div>
  );
}


export function SectionHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
      <div>
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

export function KpiCard({
  label, value, hint, accent,
}: { label: string; value: string | number; hint?: string; accent?: "default" | "warning" | "danger" | "success" }) {
  const accentBorder = accent && accent !== "default"
    ? {
      warning: "border-t-[2px] border-t-warning/40",
      danger: "border-t-[2px] border-t-danger/40",
      success: "border-t-[2px] border-t-success/40",
    }[accent]
    : "";
  return (
    <div className={`rounded-lg bg-surface border border-border ${accentBorder} p-4`}>
      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold text-foreground tabular-nums leading-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground leading-snug">{hint}</div>}
    </div>
  );
}

type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "primary";
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: BadgeTone }) {
  const cls = {
    neutral: "bg-muted text-muted-foreground border-border",
    success: "bg-success/[0.06] text-success/85 border-success/20",
    warning: "bg-warning/[0.07] text-warning-foreground/80 border-warning/25",
    danger: "bg-danger/[0.05] text-danger/85 border-danger/20",
    info: "bg-info/[0.06] text-info/85 border-info/20",
    primary: "bg-primary/[0.06] text-primary border-primary/20",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      {children}
    </span>
  );
}

export function buttonClass({
  variant = "secondary",
  size = "md",
}: { variant?: "primary" | "secondary" | "ghost"; size?: "sm" | "md" } = {}) {
  const base = "inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap";
  const sizes = {
    sm: "h-8 px-3 text-xs",
    md: "h-9 px-3.5 text-sm",
  }[size];
  const variants = {
    primary: "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm border border-transparent font-semibold",
    secondary: "bg-surface text-foreground border border-border hover:bg-muted",
    ghost: "bg-transparent text-foreground hover:bg-muted border border-transparent",
  }[variant];
  return `${base} ${sizes} ${variants}`;
}

export function Button({
  variant = "secondary",
  size = "md",
  children,
  className = "",
  ...props
}: {
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={`${buttonClass({ variant, size })} ${className}`} {...props}>{children}</button>;
}

export function SectionCard({ title, description, actions, children, padding = "default" }: { title?: string; description?: string; actions?: ReactNode; children: ReactNode; padding?: "default" | "none" }) {
  return (
    <section className="rounded-lg bg-surface border border-border">
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-border">
          <div>
            {title && <h2 className="text-sm font-semibold text-foreground">{title}</h2>}
            {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={padding === "none" ? "" : "p-5"}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground mt-0.5">{hint}</div>}
    </div>
  );
}

export function Alert({
  tone = "info",
  icon,
  title,
  children,
}: {
  tone?: "info" | "danger" | "warning" | "success";
  icon?: ReactNode;
  title?: string;
  children?: ReactNode;
}) {
  const accent = {
    info: "border-l-info/50",
    danger: "border-l-danger/50",
    warning: "border-l-warning/50",
    success: "border-l-success/50",
  }[tone];
  const iconColor = {
    info: "text-info/70",
    danger: "text-danger/70",
    warning: "text-warning-foreground/70",
    success: "text-success/70",
  }[tone];
  return (
    <div className={`rounded-lg border border-border bg-surface border-l-[2px] ${accent} px-5 py-4 flex gap-3`}>
      {icon && <span className={`shrink-0 mt-0.5 ${iconColor}`}>{icon}</span>}
      <div className="flex-1 min-w-0">
        {title && <div className="text-sm font-semibold text-foreground">{title}</div>}
        {children && <div className={title ? "mt-1" : ""}>{children}</div>}
      </div>
    </div>
  );
}
