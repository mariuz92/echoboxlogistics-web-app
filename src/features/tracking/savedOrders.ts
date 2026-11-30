/**
 * The guide's orders remembered on their own device, so the booking page can show "your orders" without an account.
 * Only the private link tokens are stored, by company, newest first.
 */

const KEY = "echobox-guide-orders";
const MAX_PER_COMPANY = 8;

interface Saved {
  slug: string;
  token: string;
  at: number;
}

function read(): Saved[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((s): s is Saved => Boolean(s) && typeof s.slug === "string" && typeof s.token === "string" && typeof s.at === "number")
      : [];
  } catch {
    return [];
  }
}

function write(list: Saved[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage blocked: the link is still shown after booking */
  }
}

export function rememberOrder(slug: string, token: string, now = Date.now()): void {
  const others = read().filter((s) => s.token !== token);
  const mine = [{ slug, token, at: now }, ...others.filter((s) => s.slug === slug)].slice(0, MAX_PER_COMPANY);
  write([...mine, ...others.filter((s) => s.slug !== slug)]);
}

/** The tokens remembered for a company, newest first. */
export function savedOrders(slug: string): string[] {
  return read()
    .filter((s) => s.slug === slug)
    .sort((a, b) => b.at - a.at)
    .map((s) => s.token);
}

export function forgetOrder(token: string): void {
  write(read().filter((s) => s.token !== token));
}
