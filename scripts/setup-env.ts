/** Creates backend/.env from the example with a fresh JWT secret. Never touches an existing file. */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const target = new URL('../backend/.env', import.meta.url);
const example = new URL('../backend/.env.example', import.meta.url);

if (existsSync(target)) {
  console.log('backend/.env already exists. Nothing was changed.');
} else {
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(target, readFileSync(example, 'utf8').replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`), { flag: 'wx', mode: 0o600 });
  console.log('Created backend/.env with a new JWT secret. Add API keys there if you have them.');
}
