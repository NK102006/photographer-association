/** The fake browser that server actions see in Vitest: its cookie jar and request headers. */
type State = { cookies: Map<string, string>; options: Map<string, Record<string, unknown>>; headers: Headers };
const holder = globalThis as unknown as { kpaRequest?: State };
export const request = (holder.kpaRequest ??= { cookies: new Map(), options: new Map(), headers: new Headers() });

export function newBrowser() {
  request.cookies.clear();
  request.options.clear();
  request.headers = new Headers();
}

export const cookieStore = {
  get: (name: string) => (request.cookies.has(name) ? { name, value: request.cookies.get(name)! } : undefined),
  set: (name: string, value: string, options: Record<string, unknown> = {}) => {
    request.options.set(name, options);
    if (options.maxAge === 0) request.cookies.delete(name);
    else request.cookies.set(name, value);
  },
};

/** Runs a server action and turns the redirect and not-found signals of Next.js into plain values. */
export async function outcome<T>(work: Promise<T>): Promise<T | { redirect: string } | { notFound: true }> {
  try {
    return await work;
  } catch (error) {
    const digest = String((error as { digest?: string }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT")) return { redirect: digest.split(";")[2] };
    if (digest === "NEXT_HTTP_ERROR_FALLBACK;404") return { notFound: true };
    throw error;
  }
}

export function form(fields: Record<string, string | string[] | Blob>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(name, item);
  }
  return data;
}
