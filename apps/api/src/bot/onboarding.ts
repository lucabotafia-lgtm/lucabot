// Onboarding mínimo por WhatsApp (3 pasos): nombre → ingreso fijo o variable → dónde guarda su plata
import { type Db, type UserRow, type PendingAction, createAccount, createPendingAction, deletePendingAction, latestPendingAction, updateUser } from '@lucabot/core';
import type { OutMessage } from '../wa/types.js';
import { norm } from './rules-parser.js';

export type OnboardingStep = 'nombre' | 'ingreso' | 'cuentas';
export interface OnboardingState { step: OnboardingStep }

export const ONBOARDING_KIND = 'onboarding';

export async function startOnboarding(db: Db, user: UserRow): Promise<OutMessage> {
  await createPendingAction<OnboardingState>(db, user.id, ONBOARDING_KIND, { step: 'nombre' }, 60 * 24 * 7);
  return { text: '¡Hola! Soy *LucaBot*, tu coach financiero 👋\nTe anoto los gastos por WhatsApp y te digo cuánto te queda libre.\n\nPrimero, ¿cómo te llamas?' };
}

export async function pendingOnboarding(db: Db, userId: string): Promise<PendingAction<OnboardingState> | null> {
  return latestPendingAction<OnboardingState>(db, userId, ONBOARDING_KIND);
}

const BANKS: { key: string; re: RegExp; make: () => { name: string; bank: string; type: 'billetera' | 'debito' | 'efectivo' | 'ahorro'; kind: 'gastar' | 'guardar' } }[] = [
  { key: 'yape', re: /\byape\b/, make: () => ({ name: 'Yape', bank: 'BCP', type: 'billetera', kind: 'gastar' }) },
  { key: 'plin', re: /\bplin\b/, make: () => ({ name: 'Plin', bank: 'Plin', type: 'billetera', kind: 'gastar' }) },
  { key: 'bcp', re: /\bbcp\b/, make: () => ({ name: 'Débito BCP', bank: 'BCP', type: 'debito', kind: 'gastar' }) },
  { key: 'bbva', re: /\bbbva\b/, make: () => ({ name: 'Débito BBVA', bank: 'BBVA', type: 'debito', kind: 'gastar' }) },
  { key: 'interbank', re: /\binterbank\b|\bibk\b/, make: () => ({ name: 'Débito Interbank', bank: 'Interbank', type: 'debito', kind: 'gastar' }) },
  { key: 'scotiabank', re: /\bscotia(bank)?\b/, make: () => ({ name: 'Débito Scotiabank', bank: 'Scotiabank', type: 'debito', kind: 'gastar' }) },
  { key: 'efectivo', re: /\befectivo\b|\bcash\b/, make: () => ({ name: 'Efectivo', bank: 'Efectivo', type: 'efectivo', kind: 'gastar' }) },
  { key: 'ahorro', re: /\bahorro(s)?\b/, make: () => ({ name: 'Ahorro', bank: 'Otro', type: 'ahorro', kind: 'guardar' }) }
];

export function cuentasMessage(): OutMessage {
  return {
    text: '¿Dónde guardas tu plata? Escríbeme las que uses (puedes poner varias):\nYape · BCP · BBVA · Interbank · Efectivo\n\nSi tienes una cuenta para guardar, agrega "ahorro".',
    buttons: [{ id: 'ob:cuentas:yape', title: 'Yape' }, { id: 'ob:cuentas:bcp', title: 'BCP' }, { id: 'ob:cuentas:efectivo', title: 'Efectivo' }]
  };
}

export function ingresoMessage(name: string): OutMessage {
  return { text: `Mucho gusto, ${name} 🙌\n¿Tu ingreso es fijo o varía mes a mes?`, buttons: [{ id: 'ob:ingreso:fijo', title: 'Fijo' }, { id: 'ob:ingreso:varia', title: 'Varía' }] };
}

/**
 * Avanza el onboarding con el texto o el id de botón recibido. Devuelve el mensaje a responder.
 * El estado vive en pending_actions (kind 'onboarding').
 */
export async function advanceOnboarding(db: Db, user: UserRow, pa: PendingAction<OnboardingState>, input: { text?: string; buttonId?: string }): Promise<OutMessage> {
  const step = pa.payload.step;
  const setStep = async (s: OnboardingStep) => {
    await deletePendingAction(db, user.id, pa.id);
    await createPendingAction<OnboardingState>(db, user.id, ONBOARDING_KIND, { step: s }, 60 * 24 * 7);
  };
  const text = (input.text ?? '').trim();
  const button = input.buttonId?.split(':') ?? [];

  if (step === 'nombre') {
    const name = text.replace(/^(me llamo|soy|mi nombre es)\s+/i, '').replace(/[^\p{L}\p{M} '-]/gu, '').trim().slice(0, 40);
    if (name.length < 2) return { text: '¿Cómo te llamas? Escríbeme tu nombre 🙂' };
    const pretty = name.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    await updateUser(db, user.id, { name: pretty });
    await setStep('ingreso');
    return ingresoMessage(pretty);
  }

  if (step === 'ingreso') {
    const t = norm(text);
    const choice = button[0] === 'ob' && button[1] === 'ingreso' ? button[2] : /fij|estable|sueldo|planilla|mensual/.test(t) ? 'fijo' : /vari|depende|cambia|freelance|negocio|independiente/.test(t) ? 'varia' : null;
    if (!choice) return ingresoMessage(user.name);
    await updateUser(db, user.id, { income_variable: choice === 'varia' });
    await setStep('cuentas');
    return cuentasMessage();
  }

  // cuentas
  const t = button[0] === 'ob' && button[1] === 'cuentas' ? button[2] : norm(text);
  const picked = BANKS.filter((b) => b.re.test(t));
  if (!picked.length) return { ...cuentasMessage(), text: 'No reconocí ninguna. Escríbeme por ejemplo "Yape y BCP" o toca una opción.' };
  let order = 0;
  for (const b of picked) {
    const a = b.make();
    await createAccount(db, user.id, { ...a, sort_order: order++ });
  }
  if (!picked.some((b) => b.key === 'ahorro') && picked.length > 0) {
    // sin cuenta para guardar no hay "Ahorrado"; se crea una opcional vacía solo si la mencionó (regla del encargo)
  }
  await deletePendingAction(db, user.id, pa.id);
  const names = picked.map((b) => b.make().name).join(', ');
  return { text: `Creé tus cuentas: ${names}.\n\nListo. Mándame tu primer gasto: por ejemplo *café 12 con yape*`, buttons: [{ id: 'q:menu', title: 'Ver menú' }] };
}
