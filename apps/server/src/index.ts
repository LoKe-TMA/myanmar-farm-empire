import { buildServer } from './app.js';
import { loadEnv } from './config/env.js';

async function main() {
  const env = loadEnv();
  const ctx = await buildServer(env);

  const shutdown = async () => {
    await ctx.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await ctx.app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((err: unknown) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
