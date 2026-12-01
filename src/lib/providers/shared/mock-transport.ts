import type { HttpTransport } from "@/lib/api-management";

/** Build a mock fetch that returns JSON for matching URL substrings. */
export function createMockJsonTransport(
  routes: Array<{
    match: string | RegExp;
    status?: number;
    body: unknown;
    headers?: Record<string, string>;
  }>,
): HttpTransport {
  return async (input) => {
    const url = String(input);
    const route = routes.find((r) =>
      typeof r.match === "string" ? url.includes(r.match) : r.match.test(url),
    );
    if (!route) {
      return new Response(JSON.stringify({ error: "mock route not found", url }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: {
        "content-type": "application/json",
        ...(route.headers ?? {}),
      },
    });
  };
}
