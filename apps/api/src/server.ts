import { buildApp } from './app.js';
import { closePool } from '@lucabot/core';

const app = await buildApp();
const port = app.env.PORT;

try {
  await app.listen({ port, host: '0.0.0.0' });
  app.log.info({ port, transport: app.transport.name, gemini: app.env.hasGemini, access_mode: app.env.ACCESS_MODE, sim: !app.env.isProd ? `http://localhost:${port}/sim` : 'off' }, 'LucaBot API arriba');
  // Lista de comandos que WhatsApp muestra al escribir "/" (solo con Meta)
  if (app.transport.name === 'meta' && 'setupCommands' in app.transport) {
    const { WA_COMMANDS, WA_PROMPTS } = await import('./wa/comandos.js');
    (app.transport as { setupCommands: (c: typeof WA_COMMANDS, p: string[]) => Promise<unknown> }).setupCommands(WA_COMMANDS, WA_PROMPTS)
      .then(() => app.log.info({ n: WA_COMMANDS.length }, 'comandos de WhatsApp registrados'))
      .catch((e: Error) => app.log.warn({ err: e.message }, 'no se pudieron registrar los comandos de WhatsApp'));
  }
} catch (e) {
  app.log.error(e);
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    app.log.info({ sig }, 'apagando');
    await app.close();
    await closePool();
    process.exit(0);
  });
}
