// Run alongside cloudflared on the same machine. No public socket or file server.
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gateway } from "../web/gateway.mjs";

export async function createRelay(origin, key) {
  if (
    !/^https:\/\/crypchat\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(
      origin,
    ) ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    throw Error("Missing or invalid site or gateway credential");
  const relay = await gateway(origin);
  const server = createServer(
    {
      headersTimeout: 4000,
      requestTimeout: 5000,
      keepAliveTimeout: 5000,
      maxHeaderSize: 8192,
    },
    (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const supplied = req.headers["x-crypchat-gateway"];
      if (
        req.socket.remoteAddress !== "127.0.0.1" ||
        req.url !== "/v1/exchange" ||
        !/^[a-f0-9]{64}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(key))
      )
        return res.writeHead(403).end();
      void relay.route(req, res);
    },
  );
  server.maxConnections = 96;
  server.setTimeout(6500, (socket) => socket.destroy());
  server.once("close", relay.close);
  return server;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const {
    CRYPCHAT_SITE,
    CREDENTIALS_DIRECTORY,
    CRYPCHAT_PORT = "8788",
  } = process.env;
  const port = Number(CRYPCHAT_PORT);
  if (
    !CREDENTIALS_DIRECTORY ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535
  )
    throw Error("Check credentials directory and port");
  const key = readFileSync(CREDENTIALS_DIRECTORY + "/gateway", "ascii").trim();
  const server = await createRelay(CRYPCHAT_SITE, key);
  server.listen(port, "127.0.0.1");
  for (const event of ["SIGINT", "SIGTERM"])
    process.once(event, () => server.close());
}
