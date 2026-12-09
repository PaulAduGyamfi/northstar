// A stand-in for Northstar's API, only for NS-369's screenshots (never part of the app). It answers
// the company web addresses page itself, keeping adds and removes in memory, and the brief's
// "Read the company's website" press as "no address saved". Every other read is forwarded to
// NS-366's stand-in (synthetic data). Run NS-366's stand-in on 8899 first, then:
// node specs/NS-369/shots/stand-in-api.mjs [port] (default 8898).
import { createServer, request } from "node:http";

const port = Number(process.argv[2] ?? 8898);
const companies = [
  { companyId: "c1", name: "Globex Example", domains: ["globex.example.com"] },
  { companyId: "c2", name: "Initech Example", domains: [] },
  {
    companyId: "c3",
    name: "Stark Example",
    domains: ["stark.example.com", "mail.stark.example.com"],
  },
];

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/settings/domains" && req.method === "GET") return send(res, 200, { companies });
  if (path === "/interviews/brief/refresh") return send(res, 409, { error: "no_domain" });
  if (path === "/settings/domains" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const { companyId, domain, action } = JSON.parse(raw);
      const c = companies.find((x) => x.companyId === companyId);
      const d = String(domain).trim().toLowerCase();
      // Enough of the real checks to show their words: a plain domain, never a shared one.
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d))
        return send(res, 400, { error: "invalid_domain" });
      if (action === "add" && d === "gmail.com") return send(res, 400, { error: "shared_domain" });
      const had = c.domains.includes(d);
      if (action === "add" && !had) c.domains = [...c.domains, d].sort();
      if (action === "remove") c.domains = c.domains.filter((x) => x !== d);
      return send(res, 200, { saved: had !== (action === "add"), domains: c.domains });
    });
    return;
  }
  const out = request(
    { host: "127.0.0.1", port: 8899, path: req.url, method: req.method, headers: req.headers },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  req.pipe(out);
}).listen(port, "127.0.0.1", () => console.log(`NS-369 stand-in API on ${port}`));
