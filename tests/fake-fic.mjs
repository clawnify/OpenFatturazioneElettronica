// A fake Fatture in Cloud API for the tests. It serves issued invoices in numbered
// pages the way the real list endpoint does (page, per_page, current_page, last_page,
// total), refuses a page size above the API's maximum of 100, and records every path
// the app asks for. The app's own provider code is bundled and run against it.
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');

const STUB = `
export const calls = [];
let backend = null;
export function setBackend(b) { backend = b; calls.length = 0; }
export async function isConnected() { return true; }
export function connect() { return { get: async (path) => { calls.push(path); return backend(path); } }; }
`;

/** Bundles the provider with the connections SDK swapped for a fake client. */
export async function loadProvider() {
  const dir = mkdtempSync(join(tmpdir(), 'fatture-'));
  await build({
    stdin: {
      contents: `export { FicProvider } from './src/server/fattureincloud.ts'; export { setBackend, calls } from '@clawnify/connections';`,
      resolveDir: resolve('.'),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: join(dir, 'provider.mjs'),
    plugins: [{
      name: 'fake-connections',
      setup(b) {
        b.onResolve({ filter: /^@clawnify\/connections$/ }, () => ({ path: 'connections', namespace: 'fake' }));
        b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: STUB, loader: 'js' }));
      },
    }],
  });
  return import(join(dir, 'provider.mjs'));
}

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

/** n invoices, newest first, all paid except those at the given positions, which are long overdue. */
export function makeDocs(n, { unpaidAt = [] } = {}) {
  const now = Date.now();
  return Array.from({ length: n }, (_, i) => {
    const date = iso(now - (i + 40) * DAY);
    const unpaid = unpaidAt.includes(i);
    return {
      id: n - i,
      number: n - i,
      numeration: null,
      date,
      entity: { name: `Cliente ${n - i}` },
      amount_net: 100,
      amount_vat: 22,
      amount_gross: 122,
      payments_list: [{ due_date: date, amount: 122, status: unpaid ? 'not_paid' : 'paid', paid_date: unpaid ? null : date }],
    };
  });
}

/** The backend behind the fake client: companies, and the issued-documents list in pages. */
export function fakeApi(docs, { withPagination = true } = {}) {
  return (path) => {
    if (path === '/user/companies') return { data: { companies: [{ id: 1, name: 'Test S.r.l.' }] } };
    const [route, query = ''] = path.split('?');
    if (route !== '/c/1/issued_documents') throw new Error(`unexpected request: ${path}`);
    const q = new URLSearchParams(query);
    const page = Number(q.get('page') ?? 1);
    const perPage = Number(q.get('per_page') ?? 5); // the API's own default is 5
    if (perPage > 100) throw new Error('per_page above the API maximum of 100');
    const data = docs.slice((page - 1) * perPage, page * perPage);
    if (!withPagination) return { data };
    return { current_page: page, data, last_page: Math.max(1, Math.ceil(docs.length / perPage)), per_page: perPage, total: docs.length };
  };
}
