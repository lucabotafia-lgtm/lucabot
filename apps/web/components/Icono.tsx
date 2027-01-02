import { ArrowLeftRight, Banknote, Bell, Brain, Calendar, ChartLine, ClipboardList, CreditCard, Download, Ellipsis, Eye, EyeOff, Flag, Flame, Gem, Handshake, House, Inbox, Lightbulb, LogOut, Mail, Mic, Pause, Pencil, PiggyBank, Play, Plus, ReceiptText, Search, Settings, Smartphone, Star, Stethoscope, Tag, Target, TrendingUp, TriangleAlert, Trophy, Users, Wallet, Blocks, Bot, Brush, Bug, Calculator, Camera, ChartColumn, CircleCheck, CircleHelp, Compass, FileText, FlaskConical, Gift, HandCoins, Hourglass, Landmark, LifeBuoy, Link2, Lock, MessageCircle, Moon, NotebookPen, Palette, PartyPopper, PenLine, Pointer, Repeat, Scale, SendHorizontal, SkipForward, SlidersHorizontal, Sprout, Trash2, TrendingDown, Upload, User, X, Briefcase, GraduationCap, ScanSearch, Zap, type LucideIcon } from "lucide-react";

/** Una sola familia de íconos de línea (Lucide) para menús y botones. Los emojis quedan en lo que el usuario elige: categorías y compromisos. */
const ICONOS: Record<string, LucideIcon> = {
  home: House, billetera: Wallet, flujo: ChartLine, transacciones: ArrowLeftRight, compromisos: ReceiptText, reportes: ClipboardList, calendario: Calendar, compartidos: Users,
  presupuestos: Target, metas: Flag, tarjetas: CreditCard, prestamos: Handshake, patrimonio: Gem, inversiones: TrendingUp, asesor: Brain, gamificacion: Trophy, notificaciones: Bell, configuracion: Settings,
  diagnostico: Stethoscope, categorias: Tag, importar: Download, plan: Star, salir: LogOut, mas: Ellipsis, correo: Mail, app: Smartphone,
  voz: Mic, ver: Eye, ocultar: EyeOff, buscar: Search, editar: Pencil, pausar: Pause, reanudar: Play, agregar: Plus, racha: Flame, efectivo: Banknote, ahorro: PiggyBank, aviso: TriangleAlert, idea: Lightbulb, bandeja: Inbox,
  estudio: GraduationCap, trabajo: Briefcase, rapido: Zap, detalle: ScanSearch, calcular: Calculator, saltar: SkipForward, asistente: Bot, filtros: SlidersHorizontal, persona: User, modulos: Blocks, tema: Palette, candado: Lock, prueba: FlaskConical, subir: Upload, borrar: Trash2, ajuste: Scale, gastar: HandCoins, banco: Landmark, escribir: PenLine, registro: NotebookPen, hecho: CircleCheck, repetir: Repeat, grafico: ChartColumn, chat: MessageCircle, espera: Hourglass, fondo: LifeBuoy, baja: TrendingDown, pdf: FileText, hormiga: Bug, noche: Moon, foto: Camera, duda: CircleHelp, cerrar: X, ligar: Link2, brujula: Compass, regalo: Gift, limpiar: Brush, brote: Sprout, tocar: Pointer, fiesta: PartyPopper, enviar: SendHorizontal,
};
export function Icono({ n, size = 18, style }: { n: string; size?: number; style?: React.CSSProperties }) {
  const I = ICONOS[n];
  return I ? <I size={size} strokeWidth={1.75} aria-hidden style={{ display: "inline-block", flex: "none", verticalAlign: "-0.2em", ...style }} /> : null;
}
