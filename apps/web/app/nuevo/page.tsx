"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { hora, soles } from "@/lib/format";
import { NuevoGastoForm } from "@/components/NuevoGastoForm";
import { useQuery } from "@/components/useQuery";
import { PageTitle, Sk, useIsPC } from "@/components/ui";

export default function NuevoPage() {
  const router = useRouter();
  const pc = useIsPC();
  const ultimas = useQuery(() => api.transactions({ period: "mes", limit: 6 }), []);

  return (
    <div className="fade-up">
      <PageTitle extra={<Link href="/transacciones" className="link">‹ Transacciones</Link>}>Nuevo gasto</PageTitle>
      <div style={{ display: "grid", gridTemplateColumns: pc ? "minmax(0, 1fr) minmax(0, 1fr)" : "1fr", gap: 14, alignItems: "start" }}>
        <div className="card">
          <NuevoGastoForm onSaved={() => { void ultimas.refetch(); router.push("/transacciones"); }} />
        </div>
        {pc && (
          <div className="card">
            <div className="lbl" style={{ marginBottom: 6 }}>Últimos registros</div>
            {!ultimas.data ? <><Sk h={40} /><div style={{ height: 8 }} /><Sk h={40} /></> : ultimas.data.items.slice(0, 6).map((t) => (
              <div className="row" key={t.id}>
                <span>{t.category?.emoji ?? (t.type === "transferencia" ? "🔄" : t.type === "ingreso" ? "💰" : "❓")} {t.merchant ?? t.category?.name ?? t.payee ?? t.note ?? "Movimiento"}<br /><small className="muted">{t.account?.name} · {hora(t.occurred_at)}</small></span>
                <span className={`amt ${t.type === "gasto" ? "neg" : t.type === "ingreso" ? "pos" : ""}`}>{t.type === "gasto" ? "−" : t.type === "ingreso" ? "+" : "↔ "}{soles(t.amount_cents)}</span>
              </div>
            ))}
            <p className="hint">En la web el registro se queda al lado de la lista: anotas y ves cómo entra.</p>
          </div>
        )}
      </div>
    </div>
  );
}
