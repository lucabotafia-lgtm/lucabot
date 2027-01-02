import { Icono } from "@/components/Icono";
import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card fade-up" style={{ textAlign: "center", padding: 28, marginTop: 20 }}>
      <div style={{ fontSize: 36 }}><Icono n="brujula" size={16} /></div>
      <h1 style={{ fontSize: 20, marginTop: 6 }}>Esta página no existe</h1>
      <p className="hint" style={{ margin: "6px 0 14px" }}>Lo que buscas está en Home, Transacciones, Flujo de caja o Presupuestos.</p>
      <Link href="/" className="btn sm">Ir al Home</Link>
    </div>
  );
}
