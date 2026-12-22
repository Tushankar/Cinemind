import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

export const GOOGLE_CLIENT = 'cinemind.apps.googleusercontent.com';
type Claims = Record<string, unknown>;

/** Stands in for Google over real HTTP: an account chooser that asks for an email, signed identity tokens, and the public keys to check them. */
export async function startFakeGoogle() {
  const keys = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, Claims>();
  const fake = {
    env: {} as Record<string, string>,
    signWith: keys.privateKey,
    realKey: keys.privateKey,
    /** The last request for a token. */
    asked: new URLSearchParams(),
    /** A one-time code that will be traded for these claims. */
    codeFor(claims: Claims): string {
      const code = randomUUID();
      codes.set(code, { iss: 'https://accounts.google.com', aud: GOOGLE_CLIENT, email_verified: true, ...claims });
      return code;
    },
    stop: () => new Promise((r) => server.close(r)),
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://fake');
    if (url.pathname === '/keys') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
    if (url.pathname === '/auth') {
      const hidden = ['redirect_uri', 'state', 'nonce'].map((n) => `<input type="hidden" name="${n}" value="${url.searchParams.get(n)}">`).join('');
      return void res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Google</title><link rel="icon" href="data:,"><form action="/chosen">${hidden}<label>Account <input name="email"></label><button>Continue</button></form>`);
    }
    if (url.pathname === '/chosen') {
      const q = Object.fromEntries(url.searchParams) as { redirect_uri: string; state: string; nonce: string; email: string };
      const code = fake.codeFor({ sub: `g-${q.email}`, email: q.email, name: 'Mira', nonce: q.nonce });
      return void res.writeHead(303, { location: `${q.redirect_uri}?${new URLSearchParams({ code, state: q.state }).toString()}` }).end();
    }
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      fake.asked = new URLSearchParams(body);
      const claims = codes.get(fake.asked.get('code') ?? '');
      if (!claims) return void res.writeHead(400).end();
      codes.delete(fake.asked.get('code')!);
      void new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuedAt().setExpirationTime('5m').sign(fake.signWith)
        .then((id_token) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id_token })));
    });
  });
  await new Promise<void>((r) => server.listen(0, 'localhost', r));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  fake.env = { GOOGLE_CLIENT_ID: GOOGLE_CLIENT, GOOGLE_CLIENT_SECRET: 'shh', GOOGLE_AUTH_URL: `${base}/auth`, GOOGLE_TOKEN_URL: `${base}/token`, GOOGLE_KEYS_URL: `${base}/keys` };
  return fake;
}
