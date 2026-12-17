// Reads every page of a numbered-page list endpoint (Fatture in Cloud: page, per_page,
// last_page), so an invoice past the first page is never silently left out of the totals.

export interface NumberedPage<T> {
  data?: T[] | null;
  last_page?: number;
}

export interface Paged<T> {
  items: T[];
  /** True when reading stopped at maxPages with more pages still to read. */
  truncated: boolean;
}

export async function fetchAllPages<T>(
  getPage: (page: number) => Promise<NumberedPage<T>>,
  opts: { perPage: number; maxPages: number; key: (item: T) => string | number },
): Promise<Paged<T>> {
  // One copy per key: a list that shifts while it is read (an invoice issued meanwhile)
  // repeats the last item of one page at the start of the next.
  const seen = new Map<string | number, T>();
  for (let page = 1; ; page++) {
    const res = await getPage(page);
    const data = res.data ?? [];
    for (const item of data) seen.set(opts.key(item), item);
    // last_page is documented on the list responses; without it, a full page may have a next one.
    const last = typeof res.last_page === "number" ? res.last_page : data.length >= opts.perPage ? page + 1 : page;
    if (page >= last) return { items: [...seen.values()], truncated: false };
    if (page >= opts.maxPages) return { items: [...seen.values()], truncated: true };
  }
}
