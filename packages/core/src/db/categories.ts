import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { Category, CategoryKind, Nature } from '../types.js';
import { normalizeText } from './accounts.js';

const COLS = 'c.id, c.user_id, c.parent_id, c.kind, c.name, c.emoji, c.nature, c.is_fixed, coalesce(p.sort_order, c.sort_order) as sort_order, c.is_active, coalesce(p.hidden, false) as hidden';
const FROM = 'from categories c left join category_prefs p on p.category_id = c.id and p.user_id = $1';

export interface ListCategoriesOpts { includeHidden?: boolean }

/**
 * Categorías base (user_id null) + las del usuario, planas, con el orden propio del usuario (category_prefs).
 * Por defecto NO trae las ocultas (listas para elegir); `includeHidden` las trae con `hidden: true`
 * (el índice del bot las necesita para etiquetar movimientos viejos).
 */
export async function listCategories(db: Db, userId: string, kind?: CategoryKind, opts: ListCategoriesOpts = {}): Promise<Category[]> {
  const params: unknown[] = [userId];
  if (kind) params.push(kind);
  return many<Category>(
    db,
    `select ${COLS} ${FROM} where (c.user_id is null or c.user_id = $1) and c.is_active ${kind ? 'and c.kind = $2' : ''} ${opts.includeHidden ? '' : 'and coalesce(p.hidden, false) = false and not exists (select 1 from category_prefs pp where pp.user_id = $1 and pp.category_id = c.parent_id and pp.hidden)'}
     order by (c.parent_id is not null), coalesce(p.sort_order, c.sort_order), c.name`,
    params
  );
}

/** Árbol: padres con `children` */
export function buildTree(flat: Category[]): Category[] {
  const byId = new Map(flat.map((c) => [c.id, { ...c, children: [] as Category[] }]));
  const roots: Category[] = [];
  for (const c of byId.values()) {
    if (c.parent_id && byId.has(c.parent_id)) byId.get(c.parent_id)!.children!.push(c);
    else roots.push(c);
  }
  return roots;
}

export async function findCategory(db: Db, userId: string, id: string): Promise<Category | null> {
  return one<Category>(db, `select ${COLS} ${FROM} where c.id = $2 and (c.user_id is null or c.user_id = $1)`, [userId, id]);
}

export interface NewCategory { kind: CategoryKind; name: string; emoji?: string; nature?: Nature | null; is_fixed?: boolean; parent_id?: string | null; sort_order?: number }

export async function createCategory(db: Db, userId: string, c: NewCategory): Promise<Category> {
  const r = await one<{ id: string }>(
    db,
    `insert into categories (user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [userId, c.parent_id ?? null, c.kind, c.name, c.emoji ?? '📦', c.nature ?? null, c.is_fixed ?? false, c.sort_order ?? 99]
  );
  return (await findCategory(db, userId, r!.id))!;
}

export class CategoryIndex {
  private byId = new Map<string, Category>();
  constructor(public readonly all: Category[]) {
    for (const c of all) this.byId.set(c.id, c);
  }
  get(id: string | null | undefined): Category | null {
    return id ? this.byId.get(id) ?? null : null;
  }
  parentOf(c: Category): Category | null {
    return c.parent_id ? this.byId.get(c.parent_id) ?? null : null;
  }
  /** Categoría de primer nivel (para presupuestos y agrupaciones) */
  root(id: string | null | undefined): Category | null {
    const c = this.get(id);
    if (!c) return null;
    return c.parent_id ? this.byId.get(c.parent_id) ?? c : c;
  }
  /** is_fixed propio de la categoría (una hija puede ser variable bajo un padre fijo, como Servicios › Recargas) */
  isFixed(id: string | null | undefined): boolean {
    const c = this.get(id);
    return c ? c.is_fixed : false;
  }
  /** Entradas que no son ingreso real: Préstamo recuperado y Deuda contraída (por nombre, para cubrir también copias del usuario) */
  isNonIncome(id: string | null | undefined): boolean {
    const c = this.get(id);
    if (!c || c.kind !== 'ingreso') return false;
    const n = normalizeText((this.parentOf(c) ?? c).name);
    return n === 'prestamo recuperado' || n === 'deuda contraida';
  }
  /** Salidas que no son gasto real: Préstamo otorgado y Deuda devuelta (plata que presto o devuelvo; por nombre, para cubrir copias del usuario) */
  isNonExpense(id: string | null | undefined): boolean {
    const c = this.get(id);
    if (!c || c.kind !== 'gasto') return false;
    const n = normalizeText((this.parentOf(c) ?? c).name);
    return n === 'prestamo otorgado' || n === 'deuda devuelta';
  }
  nature(id: string | null | undefined): Nature | null {
    const c = this.get(id);
    if (!c) return null;
    return c.nature ?? this.parentOf(c)?.nature ?? null;
  }
  /** "Comida › Almuerzo trabajo" */
  label(id: string | null | undefined): string {
    const c = this.get(id);
    if (!c) return 'Por clasificar';
    const p = this.parentOf(c);
    return p ? `${p.name} › ${c.name}` : c.name;
  }
  ref(id: string | null | undefined): { id: string; name: string; emoji: string; parent_name?: string } | null {
    const c = this.get(id);
    if (!c) return null;
    const p = this.parentOf(c);
    return p ? { id: c.id, name: c.name, emoji: c.emoji, parent_name: p.name } : { id: c.id, name: c.name, emoji: c.emoji };
  }
  /** Busca por nombre o "Padre › Hija" / "Padre > Hija" (sin tildes, sin mayúsculas) */
  byName(name: string | null | undefined, kind: CategoryKind = 'gasto'): Category | null {
    if (!name) return null;
    const parts = name.split(/›|>|\//).map((s) => normalizeText(s)).filter(Boolean);
    const target = parts[parts.length - 1];
    const parentName = parts.length > 1 ? parts[0] : null;
    const visible = this.all.filter((c) => !this.isHidden(c));
    const cands = visible.filter((c) => c.kind === kind && normalizeText(c.name) === target);
    if (!cands.length) {
      const loose = visible.filter((c) => c.kind === kind && (normalizeText(c.name).startsWith(target) || target.startsWith(normalizeText(c.name))));
      return loose[0] ?? null;
    }
    if (parentName) {
      const hit = cands.find((c) => normalizeText(this.parentOf(c)?.name ?? '') === parentName);
      if (hit) return hit;
    }
    // prefiere la del usuario, luego la de primer nivel
    return cands.find((c) => c.user_id) ?? cands.find((c) => !c.parent_id) ?? cands[0];
  }
  /** Oculta por el usuario (ella o su padre) */
  isHidden(c: Category): boolean {
    return !!c.hidden || !!this.parentOf(c)?.hidden;
  }
  /** Padres visibles (sin las ocultas por el usuario); incluye las propias */
  roots(kind: CategoryKind = 'gasto', includeHidden = false): Category[] {
    return this.all.filter((c) => c.kind === kind && !c.parent_id && (includeHidden || !c.hidden));
  }
  /** Hijas visibles de un padre; incluye las propias */
  children(parentId: string, includeHidden = false): Category[] {
    return this.all.filter((c) => c.parent_id === parentId && (includeHidden || !this.isHidden(c)));
  }
}

/** Índice con TODAS las categorías (también las ocultas, marcadas con `hidden`): las ocultas siguen etiquetando movimientos viejos */
export async function categoryIndex(db: Db, userId: string): Promise<CategoryIndex> {
  return new CategoryIndex(await listCategories(db, userId, undefined, { includeHidden: true }));
}
