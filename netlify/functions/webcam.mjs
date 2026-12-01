// Wasdale webcam (Kirk Fell and Great Gable), from https://lvc.wasdale.com/index.php
//
// That page has no image file of its own: the latest picture is written straight into
// the page as text (a "data:" image). This reads the page, takes the picture out and
// sends it back as a normal JPEG, so the dashboard can show it like any other image.
// The camera page itself refreshes every 15 minutes, so Netlify's CDN keeps the
// picture for 5 minutes: the camera sees at most a dozen requests an hour however
// many phones and screens are open.

const PAGE = "https://lvc.wasdale.com/index.php";

export default async () => {
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 9000); // Netlify stops functions after 10 s
    let r;
    try { r = await fetch(PAGE, { signal: ctl.signal, headers: { "user-agent": "EskdaleConditions/1 (Outward Bound Eskdale dashboard)" } }); }
    finally { clearTimeout(to); }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const html = await r.text();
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
