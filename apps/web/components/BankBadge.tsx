"use client";

// Inicial(es) por banco con su color aproximado. Sin logos (son marcas): cuando el dueño entregue archivos oficiales,
// basta con poner la ruta en `logo_url` del estilo correspondiente y se muestra la imagen en vez de la inicial.

export type BankStyle = { text: string; bg: string; fg?: string; logo_url?: string | null };

const STYLES = {
  bcp:        { text: "BCP", bg: "#F27405", logo_url: null },
  bbva:       { text: "BB",  bg: "#072146", logo_url: null },
  interbank:  { text: "IB",  bg: "#00A650", logo_url: null },
  scotiabank: { text: "SB",  bg: "#EC111A", logo_url: null },
  yape:       { text: "Y",   bg: "#742284", logo_url: null },
  plin:       { text: "P",   bg: "#00B4E6", logo_url: null },
  efectivo:   { text: "S/",  bg: "#1B5E3A", logo_url: null },
  ahorro:     { text: "A",   bg: "#0F766E", logo_url: null },
  otro:       { text: "?",   bg: "#6B7280", logo_url: null },
} satisfies Record<string, BankStyle>;

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

/** Estilo por nombre, banco y tipo de la cuenta. Las iniciales de "Otra" salen del nombre (hasta 2 letras). */
export function bankStyle(a: { name: string; bank?: string | null; type?: string }): BankStyle {
  const n = norm(a.name);
  const b = norm(a.bank ?? "");
  if (/\byape\b/.test(n)) return STYLES.yape;
  if (/\bplin\b/.test(n) || b === "plin") return STYLES.plin;
  for (const k of ["bcp", "bbva", "interbank", "scotiabank"] as const) if (b === k || new RegExp(`\\b${k}\\b`).test(n)) return STYLES[k];
  if (a.type === "efectivo" || b === "efectivo") return STYLES.efectivo;
  if (a.type === "ahorro" || a.type === "inversion") return STYLES.ahorro;
  const initials = a.name.split(/\s+/).filter((w) => w.length > 2 || /^[A-Z]/.test(w)).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  return { ...STYLES.otro, text: initials };
}

export function BankBadge({ account, size = 32, title }: { account: { name: string; bank?: string | null; type?: string }; size?: number; title?: string }) {
  const s = bankStyle(account);
  const font = s.text.length >= 3 ? size * 0.3 : s.text.length === 2 ? size * 0.38 : size * 0.46;
  const style: React.CSSProperties = {
    width: size, height: size, borderRadius: "50%", background: s.bg, color: s.fg ?? "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center",
    fontWeight: 800, fontSize: font, letterSpacing: s.text.length >= 3 ? "-.02em" : 0, flex: "none", fontFamily: "var(--display)", lineHeight: 1, overflow: "hidden",
  };
  if (s.logo_url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <span style={{ ...style, background: "var(--panel-2)" }} title={title ?? account.name} aria-label={account.name}><img src={s.logo_url} alt={account.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} /></span>;
  }
  return <span style={style} title={title ?? account.name} aria-label={account.name} role="img">{s.text}</span>;
}
