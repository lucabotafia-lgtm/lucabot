import { buildApp } from './app.js';
import { closePool } from '@lucabot/core';

const app = await buildApp();
const port = app.env.PORT;

try {
  await app.listen({ port, host: '0.0.0.0' });
  app.log.info({ port, transport: app.transport.name, gemini: app.env.hasGemini, access_mode: app.env.ACCESS_MODE, sim: !app.env.isProd ? `http://localhost:${port}/sim` : 'off' }, 'LucaBot API arriba');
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
