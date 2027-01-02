import { ArrowLeftRight, Banknote, Bell, Brain, Calendar, ChartLine, ClipboardList, CreditCard, Download, Ellipsis, Eye, EyeOff, Flag, Flame, Gem, Handshake, House, Inbox, Lightbulb, LogOut, Mail, Mic, Pause, Pencil, PiggyBank, Play, Plus, ReceiptText, Search, Settings, Smartphone, Star, Stethoscope, Tag, Target, TrendingUp, TriangleAlert, Trophy, Users, Wallet, type LucideIcon } from "lucide-react";

/** Una sola familia de íconos de línea (Lucide) para menús y botones. Los emojis quedan en lo que el usuario elige: categorías y compromisos. */
const ICONOS: Record<string, LucideIcon> = {
  home: House, billetera: Wallet, flujo: ChartLine, transacciones: ArrowLeftRight, compromisos: ReceiptText, reportes: ClipboardList, calendario: Calendar, compartidos: Users,
  presupuestos: Target, metas: Flag, tarjetas: CreditCard, prestamos: Handshake, patrimonio: Gem, inversiones: TrendingUp, asesor: Brain, gamificacion: Trophy, notificaciones: Bell, configuracion: Settings,
  diagnostico: Stethoscope, categorias: Tag, importar: Download, plan: Star, salir: LogOut, mas: Ellipsis, correo: Mail, app: Smartphone,
  voz: Mic, ver: Eye, ocultar: EyeOff, buscar: Search, editar: Pencil, pausar: Pause, reanudar: Play, agregar: Plus, racha: Flame, efectivo: Banknote, ahorro: PiggyBank, aviso: TriangleAlert, idea: Lightbulb, bandeja: Inbox,
};
export function Icono({ n, size = 18, style }: { n: string; size?: number; style?: React.CSSProperties }) {
  const I = ICONOS[n];
  return I ? <I size={size} strokeWidth={1.75} aria-hidden style={{ display: "inline-block", flex: "none", verticalAlign: "-0.2em", ...style }} /> : null;
}
