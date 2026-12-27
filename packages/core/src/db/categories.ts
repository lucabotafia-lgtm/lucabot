import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { Category, CategoryKind, Nature } from '../types.js';
import { normalizeText } from './accounts.js';

const COLS = 'id, user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order, is_active';

/** Categorías base (user_id null) + las del usuario, planas. Omite las globales que el usuario ocultó por su perfil (users.hidden_category_ids, módulo onboarding). */
export async function listCategories(db: Db, userId: string, kind?: CategoryKind): Promise<Category[]> {
  return many<Category>(
    db,
    `select ${COLS} from categories where (user_id is null or user_id = $1) and is_active ${kind ? 'and kind = $2' : ''}
     and not (coalesce((select u.hidden_category_ids from users u where u.id = $1), '[]'::jsonb) ?| array[id::text, coalesce(parent_id::text, '')])
     order by (parent_id is not null), sort_order, name`,
    kind ? [userId, kind] : [userId]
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
  return one<Category>(db, `select ${COLS} from categories where id = $1 and (user_id is null or user_id = $2)`, [id, userId]);
}

export interface NewCategory { kind: CategoryKind; name: string; emoji?: string; nature?: Nature | null; is_fixed?: boolean; parent_id?: string | null; sort_order?: number }

export async function createCategory(db: Db, userId: string, c: NewCategory): Promise<Category> {
  const r = await one<Category>(
    db,
    `insert into categories (user_id, parent_id, kind, name, emoji, nature, is_fixed, sort_order) values ($1,$2,$3,$4,$5,$6,$7,$8) returning ${COLS}`,
    [userId, c.parent_id ?? null, c.kind, c.name, c.emoji ?? '📦', c.nature ?? null, c.is_fixed ?? false, c.sort_order ?? 99]
  );
  return r!;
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
    const cands = this.all.filter((c) => c.kind === kind && normalizeText(c.name) === target);
    if (!cands.length) {
      const loose = this.all.filter((c) => c.kind === kind && (normalizeText(c.name).startsWith(target) || target.startsWith(normalizeText(c.name))));
      return loose[0] ?? null;
    }
    if (parentName) {
      const hit = cands.find((c) => normalizeText(this.parentOf(c)?.name ?? '') === parentName);
      if (hit) return hit;
    }
    // prefiere la del usuario, luego la de primer nivel
    return cands.find((c) => c.user_id) ?? cands.find((c) => !c.parent_id) ?? cands[0];
  }
  roots(kind: CategoryKind = 'gasto'): Category[] {
    return this.all.filter((c) => c.kind === kind && !c.parent_id);
  }
  children(parentId: string): Category[] {
    return this.all.filter((c) => c.parent_id === parentId);
  }
}

export async function categoryIndex(db: Db, userId: string): Promise<CategoryIndex> {
  return new CategoryIndex(await listCategories(db, userId));
}
