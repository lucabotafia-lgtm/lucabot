import type { BotModule, BotCtx, BotApi } from './index.js';
import { getCuentasModo, setCuentasModo, listCardLabels, createCategory, listCategories, normalizeText, type Category, type CategoryKind } from '@lucabot/core';
import { norm } from '../rules-parser.js';

// Módulo "cuentas" en WhatsApp: categorías propias por chat. Solo este módulo edita este archivo.
//  · "/categorias", "mis categorias"           → lista compacta + enlace con sesión a /categorias
//  · "nueva categoría Gym", "categoría nueva Mascota del trabajo bajo Mascotas", "crear categoría Propinas de ingreso"
// Las cuentas ("/cuentas", "saldo yape 350") ya las atiende el núcleo del bot; la pantalla completa está en /cuentas.

const EMOJI_BY_WORD: [RegExp, string][] = [
  [/gym|gimnasio|deporte|futbol|entren/, '🏋️'], [/mascota|perro|gato|vet/, '🐾'], [/viaje|vuelo|hotel/, '✈️'], [/bebe|hijo|hija|ninos|colegio/, '👶'],
  [/carro|auto|moto|gasolina/, '🚗'], [/casa|hogar|mueble/, '🏠'], [/comida|almuerzo|cena|desayuno/, '🍽️'], [/salud|medic|farmacia/, '💊'],
  [/trabajo|oficina/, '💼'], [/regalo|detalle/, '🎁'], [/propina/, '🪙'], [/ahorro|meta/, '🏦'], [/juego|hobby|musica|libro/, '🎮'], [/ropa|zapat/, '👕']
];
function guessEmoji(name: string, kind: CategoryKind): string {
  const n = normalizeText(name);
  for (const [re, e] of EMOJI_BY_WORD) if (re.test(n)) return e;
  return kind === 'ingreso' ? '💰' : '🏷️';
}

/** "nueva categoría X [bajo|en|dentro de Y] [de ingreso]" → { name, parent, kind } */
export function parseNewCategory(text: string): { name: string; parent: string | null; kind: CategoryKind } | null {
  const t = norm(text).replace(/^\//, '');
  const m = t.match(/^(?:(?:nueva|crear|crea|agregar|agrega|anadir|anade)\s+(?:una\s+)?(?:sub)?categoria|(?:sub)?categoria\s+(?:nueva|crear))\s+(.+)$/);
  if (!m) return null;
  let rest = m[1].trim();
  let kind: CategoryKind = 'gasto';
  const k = rest.match(/\s+(?:de|para|como)\s+(ingresos?|gastos?)$/);
  if (k) { kind = k[1].startsWith('ingreso') ? 'ingreso' : 'gasto'; rest = rest.slice(0, k.index).trim(); }
  let parent: string | null = null;
  const p = rest.match(/\s+(?:bajo|dentro de|debajo de|en)\s+(.+)$/);
  if (p) { parent = p[1].trim(); rest = rest.slice(0, p.index).trim(); }
  const name = rest.replace(/^["'«]|["'»]$/g, '').trim();
  if (!name || name.length > 40) return null;
  // conserva mayúsculas del texto original para el nombre
  const orig = text.trim().replace(/^\//, '');
  const i = norm(orig).indexOf(name);
  const pretty = i >= 0 ? orig.slice(i, i + name.length) : name;
  return { name: pretty.charAt(0).toUpperCase() + pretty.slice(1), parent, kind };
}

async function nuevaCategoria(ctx: BotCtx, parsed: NonNullable<ReturnType<typeof parseNewCategory>>, api: BotApi): Promise<void> {
  const { name, parent, kind } = parsed;
  let parentCat: Category | null = null;
  if (parent) {
    parentCat = ctx.idx.byName(parent, kind);
    if (!parentCat) return api.reply(ctx, { text: `No encontré la categoría "${parent}". Tus categorías principales: ${ctx.idx.roots(kind).map((c) => c.name).join(', ')}.` });
    if (parentCat.parent_id) parentCat = ctx.idx.parentOf(parentCat); // solo dos niveles: si nombró una hija, cuelga del padre
  }
  const all = await listCategories(api.db, ctx.user.id, kind, { includeHidden: true });
  const dup = all.find((c) => normalizeText(c.name) === normalizeText(name) && (c.parent_id ?? null) === (parentCat?.id ?? null));
  if (dup) return api.reply(ctx, { text: dup.hidden ? `"${dup.name}" ya existe pero está oculta. Muéstrala desde la web: ${await api.loginLink(ctx.user.id, '/categorias')}` : `Ya tienes la categoría ${dup.emoji} ${ctx.idx.label(dup.id)}.` });
  const c = await createCategory(api.db, ctx.user.id, { kind, name, emoji: guessEmoji(name, kind), parent_id: parentCat?.id ?? null, nature: parentCat?.nature ?? (kind === 'gasto' ? 'gusto' : null), is_fixed: parentCat?.is_fixed ?? false });
  const label = parentCat ? `${parentCat.name} › ${c.name}` : c.name;
  const extra = parentCat ? '' : kind === 'gasto' ? ' Quedó como gusto y variable; cámbialo en la web si es necesidad o fijo.' : '';
  return api.reply(ctx, { text: `✅ Creé la categoría ${c.emoji} ${label}.${extra}\nYa puedes usarla: "gym 80" o "${c.name.toLowerCase()}" al clasificar un gasto.` });
}

async function listar(ctx: BotCtx, api: BotApi): Promise<void> {
  const bloque = (kind: CategoryKind) => ctx.idx.roots(kind).map((c) => {
    const kids = ctx.idx.children(c.id);
    const own = c.user_id ? ' ✨' : '';
    return `${c.emoji} ${c.name}${own}${kids.length ? `: ${kids.map((k) => `${k.name}${k.user_id ? ' ✨' : ''}`).join(', ')}` : ''}`;
  });
  const link = await api.loginLink(ctx.user.id, '/categorias');
  const lines = ['🏷️ *Tus categorías*', '', '*Gastos*', ...bloque('gasto'), '', '*Ingresos*', ...bloque('ingreso'), '', '✨ = creadas por ti.', 'Para crear una: "nueva categoría Gym" o "nueva categoría Croquetas bajo Mascotas".', `Editar, ocultar u ordenar: ${link}`];
  let text = lines.join('\n');
  if (text.length > 1024) text = text.slice(0, 1000).replace(/\n[^\n]*$/, '') + `\n…\nTodo en la web: ${link}`;
  return api.reply(ctx, { text });
}

export const module: BotModule = {
  name: 'cuentas',
  async handleText(ctx, text, api) {
    const t = norm(text);
    const modo = t.match(/^\/?(?:(?:quiero|pon|ponme|cambia|cambiar|pasa|pasar|activa|activar|usar)\s+(?:a\s+|en\s+|al\s+|el\s+)?)?modo\s+(practico|detallado|de cuentas|cuentas)$/);
    if (modo) {
      if (modo[1] === 'practico' || modo[1] === 'detallado') await setCuentasModo(api.db, ctx.user.id, modo[1]);
      const cur = await getCuentasModo(api.db, ctx.user.id);
      const names = new Map(ctx.accounts.map((a) => [a.id, a.name]));
      const labels = await listCardLabels(api.db, ctx.user.id);
      const link = await api.loginLink(ctx.user.id, '/billetera');
      const txt = cur === 'detallado'
        ? `🔎 *Modo Detallado*: cada cuenta va por separado y su saldo cuadra con tu banco. La primera vez que vea una tarjeta nueva en una captura, te pregunto de qué cuenta sale y lo recuerdo.\n\nCrea tus cuentas con su número, por ejemplo "BBVA 1234", para escribirme "café 12 con la 1234":\n${link}`
        : '⚡ *Modo Práctico*: una cuenta por banco y casi sin preguntas. Tus tarjetas de crédito siguen aparte, porque es plata que todavía debes.';
      await api.reply(ctx, { text: `${txt}${labels.length ? `\n\nTarjetas que ya reconozco:\n${labels.map((l) => `· ${l.label} → ${names.get(l.account_id) ?? 'cuenta'}`).join('\n')}` : ''}\n\nPara cambiar escribe *${cur === 'detallado' ? 'modo práctico' : 'modo detallado'}*.` });
      return true;
    }
    if (/^\/?(categorias|mis categorias|ver categorias|lista de categorias)$/.test(t)) { await listar(ctx, api); return true; }
    const parsed = parseNewCategory(text);
    if (parsed) { await nuevaCategoria(ctx, parsed, api); return true; }
    return false;
  },
  menuLines: () => ['🏷️ /categorias · tus categorías y crear nuevas']
};
