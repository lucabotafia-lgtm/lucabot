"use client";

// Logo de cada banco (archivos que entregó el dueño, en public/bancos): fondo blanco en modo claro y de color en modo oscuro.
// Lo que no tiene logo (efectivo, ahorro sin banco, otros bancos) usa sus iniciales. Los logos son marcas de cada banco.

export type BankStyle = { text: string; bg: string; fg?: string; logo?: string };

const STYLES = {
  bcp:        { text: "BCP", bg: "#00337F", logo: "bcp" },
  bbva:       { text: "BB",  bg: "#001491", logo: "bbva" },
  interbank:  { text: "IB",  bg: "#00713A", logo: "interbank" },
  scotiabank: { text: "SB",  bg: "#ED3729", logo: "scotiabank" },
  yape:       { text: "Y",   bg: "#751A94", logo: "yape" },
  plin:       { text: "P",   bg: "#0A6F8F", logo: "plin" },
  efectivo:   { text: "S/",  bg: "#1B5E3A" },
  ahorro:     { text: "A",   bg: "#0F766E" },
  otro:       { text: "?",   bg: "#6B7280" },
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
    width: size, height: size, borderRadius: Math.round(size * 0.26), background: s.bg, color: s.fg ?? "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center",
    fontWeight: 800, fontSize: font, letterSpacing: s.text.length >= 3 ? "-.02em" : 0, flex: "none", fontFamily: "var(--display)", lineHeight: 1, overflow: "hidden",
  };
  if (s.logo) {
    return (
      <span className="bk-logo" style={{ width: size, height: size, borderRadius: Math.round(size * 0.26) }} title={title ?? account.name} aria-label={account.name} role="img">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="bk-claro" src={`/bancos/${s.logo}-claro.png`} alt="" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="bk-oscuro" src={`/bancos/${s.logo}-oscuro.png`} alt="" />
      </span>
    );
  }
  return <span style={style} title={title ?? account.name} aria-label={account.name} role="img">{s.text}</span>;
}
