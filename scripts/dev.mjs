import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const server = await createServer();
await server.listen();
const url = server.resolvedUrls.local[0].replace(/\/$/, '');
const app = spawn(createRequire(import.meta.url)('electron'), ['.', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, STRATE_DEV_URL: url } });
app.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
