// Wasdale webcam (Kirk Fell and Great Gable), from https://lvc.wasdale.com/index.php
//
// That page has no image file of its own: the latest picture is written straight into
// the page as text (a "data:" image). This reads the page, takes the picture out and
// sends it back as a normal JPEG, so the dashboard can show it like any other image.
// The camera page itself refreshes every 15 minutes, so Netlify's CDN keeps the
// picture for 5 minutes: the camera sees at most a dozen requests an hour however
// many phones and screens are open.
//
// Certificate note (1 Dec 2026): lvc.wasdale.com doesn't send its intermediate
// certificate. Browsers fetch it themselves, but Node doesn't, so a plain fetch fails
// with UNABLE_TO_VERIFY_LEAF_SIGNATURE. When that happens we do what a browser does:
// read the "CA Issuers" address from the site's certificate, download that intermediate,
// and connect again with it added. The connection is still fully verified against the
// normal trusted roots. If the site ever sends its full chain, the plain fetch just works.

import tls from "node:tls";
import https from "node:https";
import { X509Certificate } from "node:crypto";

const PAGE = "https://lvc.wasdale.com/index.php";
const HOST = "lvc.wasdale.com";
const UA = "EskdaleConditions/1 (Outward Bound Eskdale dashboard)";
let extraCa = null; // the downloaded intermediates, kept while the function stays warm

export default async () => {
  const deadline = Date.now() + 9000; // Netlify stops functions after 10 s
  try {
    let html;
    try {
      html = await plainFetch(deadline);
    } catch (err) {
      const code = err && err.cause && err.cause.code;
      if (code !== "UNABLE_TO_VERIFY_LEAF_SIGNATURE" && code !== "UNABLE_TO_GET_ISSUER_CERT_LOCALLY") throw err;
      if (!extraCa) extraCa = await fetchIntermediate(deadline);
      html = await verifiedGet(extraCa, deadline);
    }
    const m = /src=["']data:image\/(jpe?g|png|webp);base64,([A-Za-z0-9+/=\s]+)["']/i.exec(html);
    if (!m) return fail("format", "no picture found on the webcam page", 120);
    const bytes = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
    if (bytes.length < 1000) return fail("format", "picture too small", 120);
    const type = m[1].toLowerCase().startsWith("jp") ? "image/jpeg" : `image/${m[1].toLowerCase()}`;
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": type,
        "cache-control": "public, max-age=300",
        "netlify-cdn-cache-control": "public, s-maxage=300, durable",
        "x-fetched-at": new Date().toISOString(),
      },
    });
  } catch (err) {
    const c = err && err.cause;
    return fail("upstream", [String(err && err.message || err), c && (c.code || c.message)].filter(Boolean).join(": "), 60);
  }
};

async function plainFetch(deadline) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), Math.max(1000, deadline - Date.now()));
  try {
    const r = await fetch(PAGE, { signal: ctl.signal, headers: { "user-agent": UA } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(to); }
}

// Look at the site's own certificate only to read where its issuer can be downloaded.
// Nothing is sent over this connection; it is closed straight away.
function issuerUrl(deadline) {
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host: HOST, port: 443, servername: HOST, rejectUnauthorized: false }, () => {
      const cert = s.getPeerCertificate();
      s.destroy();
      const ia = cert && cert.infoAccess && cert.infoAccess["CA Issuers - URI"];
      if (ia && ia[0]) resolve(ia[0]); else reject(new Error("no CA Issuers address in certificate"));
    });
    s.setTimeout(Math.max(1000, deadline - Date.now()), () => { s.destroy(); reject(new Error("certificate check timed out")); });
    s.on("error", reject);
  });
}

// Follow the "CA Issuers" addresses up the chain (at most 3 steps), like a browser does,
// until we reach a certificate issued by one of the normal trusted roots.
async function fetchIntermediate(deadline) {
  const roots = new Set(tls.rootCertificates.map(pem => { try { return new X509Certificate(pem).subject; } catch (e) { return null; } }));
  const pems = [];
  let url = await issuerUrl(deadline);
  for (let i = 0; i < 3 && url; i++) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), Math.max(1000, deadline - Date.now()));
    let x;
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error(`intermediate HTTP ${r.status}`);
      x = new X509Certificate(Buffer.from(await r.arrayBuffer())); // DER or PEM
    } finally { clearTimeout(to); }
    pems.push(x.toString());
    if (x.subject === x.issuer || roots.has(x.issuer)) break;
    const m = /CA Issuers - URI:(\S+)/.exec(x.infoAccess || "");
    url = m ? m[1] : null;
  }
  return pems;
}

function verifiedGet(intermediatePems, deadline) {
  return new Promise((resolve, reject) => {
    const req = https.get(PAGE, {
      headers: { "user-agent": UA },
      ca: [...tls.rootCertificates, ...intermediatePems], // normal roots plus the missing links; still verified
    }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const parts = [];
      res.on("data", d => parts.push(d));
      res.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
      res.on("error", reject);
    });
    req.setTimeout(Math.max(1000, deadline - Date.now()), () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

function fail(error, detail, cdnSeconds) {
  return new Response(JSON.stringify({ error, detail }), {
    status: 502,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "netlify-cdn-cache-control": `public, s-maxage=${cdnSeconds}`,
    },
  });
}

export const config = { path: "/api/webcam" };
