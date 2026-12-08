// Serves Dashboard.html with its sample data, for looking at the page outside the Sheet.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const file = fileURLToPath(new URL("./Dashboard.html", import.meta.url));
const port = Number(process.env.PORT ?? 4173);
createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`Dashboard preview on http://localhost:${port}`));
