// The invoice list is read page by page, so an invoice past the first page is not silently
// left out of the totals. Run: node --test tests/pagination.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadProvider, makeDocs, fakeApi } from './fake-fic.mjs';

const { FicProvider, setBackend, calls } = await loadProvider();

async function read(backend) {
  setBackend(backend);
  const provider = await FicProvider.create({});
  const result = await provider.listInvoices();
  const listCalls = calls.filter((p) => p.includes('/issued_documents'));
  return { ...result, listCalls };
}

test('an old overdue invoice on page 3 is found, and every page asks for the largest page size', async () => {
  const { invoices, truncated, listCalls } = await read(fakeApi(makeDocs(250, { unpaidAt: [200] })));
  assert.equal(invoices.length, 250);
  assert.equal(truncated, false);
  assert.equal(invoices.filter((i) => i.daysOverdue !== null).length, 1);
  assert.equal(listCalls.length, 3);
  listCalls.forEach((p, i) => {
    assert.match(p, new RegExp(`[?&]page=${i + 1}(&|$)`));
    assert.match(p, /[?&]per_page=100(&|$)/);
  });
});

test('newest first, as the API returns them', async () => {
  const { invoices } = await read(fakeApi(makeDocs(250)));
  assert.equal(invoices[0].id, 250);
  assert.equal(invoices[249].id, 1);
});

test('an exact multiple of the page size stops at the last page, with no extra request', async () => {
  const { invoices, listCalls } = await read(fakeApi(makeDocs(200)));
  assert.equal(invoices.length, 200);
  assert.equal(listCalls.length, 2);
});

test('a small account and an empty one take one request', async () => {
  for (const n of [3, 0]) {
    const { invoices, truncated, listCalls } = await read(fakeApi(makeDocs(n)));
    assert.equal(invoices.length, n);
    assert.equal(truncated, false);
    assert.equal(listCalls.length, 1);
  }
});

test('an account larger than the cap reads the newest 2,000 and says the rest was left out', async () => {
  const { invoices, truncated, listCalls } = await read(fakeApi(makeDocs(2500)));
  assert.equal(invoices.length, 2000);
  assert.equal(truncated, true);
  assert.equal(listCalls.length, 20);
  assert.equal(invoices[0].id, 2500);
});

test('exactly the cap is not reported as truncated', async () => {
  const { invoices, truncated, listCalls } = await read(fakeApi(makeDocs(2000)));
  assert.equal(invoices.length, 2000);
  assert.equal(truncated, false);
  assert.equal(listCalls.length, 20);
});

test('a response without pagination fields keeps reading while pages come back full', async () => {
  const { invoices, truncated, listCalls } = await read(fakeApi(makeDocs(250), { withPagination: false }));
  assert.equal(invoices.length, 250);
  assert.equal(truncated, false);
  assert.equal(listCalls.length, 3);
});

test('a list that shifts while it is read (an invoice issued meanwhile) leaves no duplicate', async () => {
  const docs = makeDocs(250, { unpaidAt: [120] });
  // Page 1 is served before a new invoice exists, every later page after it: page 2 starts
  // with page 1's last item.
  const before = fakeApi(docs);
  const after = fakeApi([{ ...docs[0], id: 999, number: 999 }, ...docs]);
  const shifted = (path) => (new URLSearchParams(path.split('?')[1] ?? '').get('page') === '1' ? before(path) : after(path));
  const { invoices } = await read(shifted);
  const ids = invoices.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(invoices.length, 250);
  assert.equal(invoices.filter((i) => i.daysOverdue !== null).length, 1);
});
