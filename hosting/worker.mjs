// Static assets bypass this handler. Only the exact exchange endpoint can reach the tunnel.
const hex = /^[a-f0-9]{64}$/;
const maxBytes = 33500;
function reject(status) {
  return Response.json(
    { error: "Request rejected", correlation: crypto.randomUUID() },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(status === 429 ? { "Retry-After": "10" } : {}),
      },
    },
  );
}
async function digest(value) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const check = url.pathname === "/v1/access";
    if ((!check && url.pathname !== "/v1/exchange") || url.search)
      return reject(404);
    if (request.method !== "POST") return reject(405);
    const headers = request.headers;
    if (
      !env.SITE ||
      url.protocol !== "https:" ||
      url.origin !== env.SITE ||
      headers.get("Origin") !== env.SITE
    )
      return reject(403);
    try {
      const ip = headers.get("CF-Connecting-IP");
      if (!ip || !env.RELAY || !hex.test(env.GATEWAY_KEY) || !env.DEVICE_HASHES)
        return reject(503);
      if (!(await env.IP_LIMIT.limit({ key: ip })).success) return reject(429);
      const key = headers.get("X-CrypChat-Device");
      const auth = headers.get("Authorization");
      if (!hex.test(key) || (!check && !/^Bearer [a-f0-9]{64}$/.test(auth)))
        return reject(401);
      const id = await digest(key);
      if (!env.DEVICE_HASHES.split(",").includes(id)) return reject(403);
      if (!(await env.DEVICE_LIMIT.limit({ key: id })).success)
        return reject(429);
      if (check)
        return request.body
          ? reject(400)
          : new Response(null, {
              status: 204,
              headers: { "Cache-Control": "no-store" },
            });
      if (
        headers.get("Content-Type") !== "application/json" ||
        headers.has("Content-Encoding")
      )
        return reject(400);
      const length = Number(headers.get("Content-Length"));
      if (!Number.isSafeInteger(length) || length <= 0) return reject(400);
      if (length > maxBytes) return reject(413);
      const body = await request.arrayBuffer();
      if (body.byteLength !== length) return reject(400);
      // VPC binds host and port. Never forward a caller URL, cookies or device key.
      const upstream = await env.RELAY.fetch(
        new Request("http://relay.internal/v1/exchange", {
          method: "POST",
          redirect: "manual",
          body,
          headers: {
            "Content-Type": "application/json",
            Origin: env.SITE,
            Authorization: auth,
            "X-CrypChat-Gateway": env.GATEWAY_KEY,
          },
          signal: AbortSignal.timeout(4000),
        }),
      );
      if (upstream.status !== 200)
        return reject(
          [400, 401, 403, 409, 413, 429].includes(upstream.status)
            ? upstream.status
            : 503,
        );
      return new Response(upstream.body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return reject(503);
    }
  },
};
