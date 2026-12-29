// Cloudflare Pages proxy for the Neon-backed admin API.
// Configure NEON_API_URL to the deployed Neon Function invocation URL (ending in /).
export async function onRequest(context) {
  const { request, env } = context;
  if (!env.NEON_API_URL) {
    return Response.json({ error: "Admin API is not connected yet: NEON_API_URL is missing." }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const incoming = new URL(request.url);
  if (!incoming.pathname.startsWith("/api/admin/") && incoming.pathname !== "/api/admin") {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  let base;
  try {
    base = new URL(env.NEON_API_URL);
  } catch {
    return Response.json({ error: "Admin API configuration is invalid." }, { status: 503 });
  }
  if (base.protocol !== "https:" || (!base.hostname.includes(".compute.") || !base.hostname.endsWith(".aws.neon.tech"))) {
    return Response.json({ error: "Admin API must use the trusted Neon HTTPS Function URL." }, { status: 503 });
  }

  const target = new URL(incoming.pathname + incoming.search, base);
  const headers = new Headers();
  for (const name of ["authorization", "content-type", "accept"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return fetch(target, {
    method: request.method,
    headers,
    body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
    redirect: "manual",
  });
}
