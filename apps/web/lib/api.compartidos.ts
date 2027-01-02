// Cliente del API de los módulos Compartidos (/api/compartidos) e Importar (/api/importar). Solo este módulo edita este archivo.
import { ApiFail } from "./api";
import type { Color, TxType } from "./types";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiFail(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Algo falló. Inténtalo de nuevo.");
  return json as T;
}

// ---------- tipos Compartidos ----------
export type Member = { user_id: string; name: string; share_pct: number; role?: "owner" | "member"; is_me?: boolean };
export type SpaceItem = { id: string; name: string; emoji: string; role: "owner" | "member"; share_pct: number; members: Member[]; total_cents: number; my_part_cents: number; cards: number; invite_code: string | null };
export type Overview = { month: string; spaces: SpaceItem[]; my_part_total_cents: number; total_cents: number };
export type Invite = { code: string; link: string; whatsapp_text: string };
export type Debt = { from_user_id: string; from_name: string; to_user_id: string; to_name: string; amount_cents: number };
export type SpaceExpense = { id: string; transaction_id: string; occurred_at: string; merchant: string | null; amount_cents: number; payer: { id: string; name: string }; is_mine: boolean; category: { name: string; emoji: string } | null; split: { user_id: string; pct: number; cents: number; name: string }[]; note: string | null };
export type SharedAccount = { account_id: string; user_id: string; user_name: string; name: string; bank: string | null; type: string; balance_cents: number; is_mine: boolean };
export type SpaceBudget = { category: { id: string; name: string; emoji: string }; limit_cents: number; used_cents: number; pct: number; color: Color };
export type SpaceGoal = { id: string; name: string; emoji: string; target_cents: number; deadline: string | null; saved_cents: number; by_user: { user_id: string; name: string; amount_cents: number }[] };
export type CardMode = "yo_asumo" | "me_devuelve" | "preguntar";
export type CardView = { id: string; account_id: string; account_name: string; account_bank: string | null; person_name: string; person_user_id: string | null; mode: CardMode; alert_limit_cents: number | null; month_cents: number; avg3_cents: number; over_limit: boolean; is_mine: boolean; recent: { id: string; occurred_at: string; merchant: string | null; amount_cents: number; category: { name: string; emoji: string } | null }[] };
export type Loan = { id: string; borrower_name: string; amount_cents: number; paid_cents: number; status: "pendiente" | "pagado"; created_at: string };
export type SpaceDetail = {
  space: { id: string; name: string; emoji: string; role: "owner" | "member"; owner_id: string };
  month: string; members: Member[];
  summary: { total_cents: number; my_part_cents: number; my_paid_cents: number; parts: { user_id: string; name: string; paid_cents: number; part_cents: number; net_cents: number }[]; debts: Debt[] };
  expenses: SpaceExpense[]; accounts: SharedAccount[]; budgets: SpaceBudget[]; goals: SpaceGoal[]; cards: CardView[]; loans: Loan[];
  invite: { code: string; expires_at: string } | null;
};

export const compartidos = {
  overview: (month?: string) => call<Overview>("GET", `/api/compartidos${month ? `?month=${month}` : ""}`),
  create: (b: { name: string; emoji?: string; invited_name?: string }) => call<{ space: { id: string; name: string }; invite: Invite }>("POST", "/api/compartidos/spaces", b),
  detail: (id: string, month?: string) => call<SpaceDetail>("GET", `/api/compartidos/spaces/${id}${month ? `?month=${month}` : ""}`),
  invite: (id: string, invited_name?: string) => call<Invite>("POST", `/api/compartidos/spaces/${id}/invites`, { invited_name }),
  join: (code: string) => call<{ ok: boolean; space: { id: string; name: string; emoji: string }; already: boolean }>("POST", "/api/compartidos/join", { code }),
  setShare: (id: string, userId: string, share_pct: number) => call<{ members: Member[] }>("PATCH", `/api/compartidos/spaces/${id}/members/${userId}`, { share_pct }),
  setAccount: (id: string, account_id: string, shared: boolean) => call<{ ok: boolean }>("PUT", `/api/compartidos/spaces/${id}/accounts`, { account_id, shared }),
  share: (id: string, transaction_id: string, split?: { user_id: string; pct: number }[]) => call<SpaceExpense>("POST", `/api/compartidos/spaces/${id}/expenses`, { transaction_id, split }),
  unshare: (id: string, eid: string) => call<{ ok: boolean }>("DELETE", `/api/compartidos/spaces/${id}/expenses/${eid}`),
  settle: (id: string, from_user_id: string, to_user_id: string, amount_cents: number) => call<{ id: string }>("POST", `/api/compartidos/spaces/${id}/settlements`, { from_user_id, to_user_id, amount_cents }),
  putBudget: (id: string, category_id: string, limit_cents: number) => call<unknown>("PUT", `/api/compartidos/spaces/${id}/budgets`, { category_id, limit_cents }),
  createGoal: (id: string, b: { name: string; emoji?: string; target_cents: number; deadline?: string | null }) => call<SpaceGoal>("POST", `/api/compartidos/spaces/${id}/goals`, b),
  contribute: (id: string, gid: string, amount_cents: number) => call<{ ok: boolean }>("POST", `/api/compartidos/spaces/${id}/goals/${gid}/contributions`, { amount_cents }),
  createCard: (id: string, b: { account_id: string; person_name: string; person_user_id?: string | null; mode: CardMode; alert_limit_cents?: number | null }) => call<CardView>("POST", `/api/compartidos/spaces/${id}/cards`, b),
  patchCard: (cardId: string, b: { mode?: CardMode; alert_limit_cents?: number | null; is_active?: boolean }) => call<CardView>("PATCH", `/api/compartidos/cards/${cardId}`, b),
  consumo: (cardId: string, b: { amount_cents: number; merchant?: string | null; category_id?: string | null; mode?: "yo_asumo" | "me_devuelve" | null }) => call<{ needs_choice?: boolean; transaction_id?: string }>("POST", `/api/compartidos/cards/${cardId}/consumos`, b),
  payLoan: (loanId: string, amount_cents: number) => call<Loan>("POST", `/api/compartidos/loans/${loanId}/pay`, { amount_cents }),
};

// ---------- tipos Importar ----------
export type ImportKind = "whatsapp" | "tabla" | "estado_cuenta";
export type RowState = "nuevo" | "duplicado" | "dudoso" | "sin_monto" | "omitido";
export type ImportRow = { i: number; date: string; time?: string | null; type: TxType; amount_cents: number; currency: string; description: string; note?: string | null; category_id: string | null; category_label?: string | null; account_id: string | null; author?: string | null; source_line?: string | null; image?: string | null; state: RowState; match_id?: string | null; include: boolean; tx_id?: string | null; to_account_id?: string | null; passthrough?: boolean; payee?: string | null };
export type ColumnInfo = { index: number; header: string; samples: string[]; guess: string | null };
export type Mapping = { header_row: number; fecha?: number | null; monto?: number | null; cargo?: number | null; abono?: number | null; descripcion?: number | null; categoria?: number | null; cuenta?: number | null; tipo?: number | null; hora?: number | null; operacion?: number | null };
export type BatchSummary = { total?: number; nuevo?: number; duplicado?: number; dudoso?: number; sin_monto?: number; omitido?: number; a_importar?: number; monto_a_importar_cents?: number; fotos?: number; fotos_leidas?: number; fotos_por_leer?: number; sin_gemini?: boolean; sin_categoria?: number; autores?: { name: string; n: number }[]; desde?: string | null; hasta?: string | null; importados?: number; deshechos?: number; cuentas_faltan?: string[]; categorias_faltan?: string[]; ajustes_explicados?: { id: string; account_name: string; diff_cents: number; explained_cents: number; pending_cents: number; currency: string }[]; errores?: string[] };
export type Batch = { id: string; kind: ImportKind; filename: string; size_bytes: number; status: "procesando" | "listo" | "importando" | "importado" | "deshecho" | "error"; stage: string | null; progress_done: number; progress_total: number; options: { account_id?: string | null; signo?: "normal" | "invertido"; formato?: string }; mapping: Mapping | null; columns?: ColumnInfo[] | null; table_sample?: (string | number | null)[][] | null; rows: ImportRow[]; summary: BatchSummary; error: string | null; imported_count: number; created_at: string; imported_at: string | null; undone_at: string | null };
export type BatchLite = Omit<Batch, "rows" | "columns" | "table_sample">;

export const importar = {
  async subir(file: File, kind: ImportKind, opts: { account_id?: string; signo?: "normal" | "invertido" } = {}): Promise<{ id: string }> {
    const fd = new FormData();
    fd.append("kind", kind);
    if (opts.account_id) fd.append("account_id", opts.account_id);
    if (opts.signo) fd.append("signo", opts.signo);
    fd.append("file", file, file.name);
    const res = await fetch("/importar/subir", { method: "POST", body: fd, credentials: "same-origin" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiFail(res.status, json?.error?.code ?? "error", json?.error?.message ?? "No se pudo subir el archivo");
    return json as { id: string };
  },
  lotes: () => call<{ items: BatchLite[] }>("GET", "/api/importar/lotes"),
  lote: (id: string) => call<Batch>("GET", `/api/importar/lotes/${id}`),
  borrar: (id: string) => call<{ ok: boolean }>("DELETE", `/api/importar/lotes/${id}`),
  mapear: (id: string, m: Partial<Mapping> & { signo?: "normal" | "invertido"; account_id?: string | null }) => call<{ rows: ImportRow[]; mapping: Mapping; summary: BatchSummary }>("POST", `/api/importar/lotes/${id}/mapear`, m),
  filas: (id: string, b: { ids?: number[]; where?: { description?: string; author?: string; state?: RowState; category_id?: string | null; all?: boolean }; set: Partial<Pick<ImportRow, "category_id" | "account_id" | "include" | "type" | "description" | "amount_cents" | "date">> }) => call<{ changed: number; rows: ImportRow[]; summary: BatchSummary }>("PATCH", `/api/importar/lotes/${id}/filas`, b),
  importar: (id: string) => call<{ ok: boolean; imported: number }>("POST", `/api/importar/lotes/${id}/importar`),
  deshacer: (id: string) => call<{ ok: boolean; removed: number }>("POST", `/api/importar/lotes/${id}/deshacer`),
};
