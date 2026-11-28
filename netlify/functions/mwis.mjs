// Lake District mountain forecast from MWIS (Mountain Weather Information Service).
//
// MWIS agreed (Nov 2026) that the centre can use the forecast from their website,
// with a credit to them. The dashboard credits MWIS and links to the full forecast.
//
// MWIS has no data feed, so this reads their plain "low-graphics" page for the
// Lake District and pulls out the day-by-day fields and the Planning Outlook.
// MWIS updates the forecast about once a day, so Netlify's CDN keeps the answer
// for an hour: MWIS sees at most a couple of requests an hour however many
// phones and screens are open.

const PAGE = "https://www.mwis.org.uk/forecasts/english-and-welsh/lake-district/text";
const LINK = "https://www.mwis.org.uk/forecasts/english-and-welsh/lake-district";

export default async () => {
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 9000); // Netlify stops functions after 10 s
    let r;
    try { r = await fetch(PAGE, { signal: ctl.signal, headers: { "user-agent": "EskdaleConditions/1 (Outward Bound Eskdale dashboard; MWIS credited)" } }); }
    finally { clearTimeout(to); }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const out = parseMwis(await r.text());
    if (!out.days.length) return reply({ error: "format", detail: "no forecast days found" }, 502, 600);
    return reply({ source: "MWIS", area: "Lake District", link: LINK, fetchedAt: new Date().toISOString(), ...out }, 200, 3600);
  } catch (err) {
    return reply({ error: "upstream", detail: String(err && err.message || err) }, 502, 600);
  }
};

const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];

function clean(s) {
  return String(s || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#0?39;|&rsquo;|&lsquo;/g, "'").replace(/&ndash;/g, "–").replace(/&mdash;/g, "—")
    .replace(/&deg;/g, "°").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/\s+/g, " ").trim();
}

// "Saturday 28 November 2026" -> "2026-11-28"
function isoDate(s) {
  const m = /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})/.exec(s || "");
  if (!m) return null;
  const mo = MONTHS.indexOf(m[2].toLowerCase());
  if (mo < 0) return null;
  return `${m[3]}-${String(mo + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

// Kept as a plain function (no Node APIs) so it can be tested in a browser too.
export function parseMwis(html) {
  const h = String(html).replace(/\s+/g, " ");
  const keys = [
    [/^headline/i, "headline"], [/^how windy/i, "wind"], [/^effect of the wind/i, "windEffect"],
    [/^how wet/i, "wet"], [/^cloud on the hills/i, "cloud"], [/^chance of cloud free/i, "cloudFree"],
    [/^sunshine/i, "sun"], [/^how cold/i, "cold"], [/^freezing level/i, "freezing"], [/^summary for all/i, "summary"],
  ];
  const parts = h.split(/<div id="Forecast\d+"/).slice(1);
  const days = [];
  let updated = null;
  for (let part of parts) {
    part = part.split('class="forecast-area--planning-outlook"')[0];
    const title = clean((/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(part) || [])[1]);
    const day = { date: isoDate(title), title };
    const up = /Last updated\s*([^<]+)</i.exec(part);
    if (up && !updated) updated = clean(up[1]);
    const rowRe = /<h4>([\s\S]*?)<\/h4>\s*<\/div>\s*<div class="col-12 col-lg-7[^"]*">([\s\S]*?)<\/div>\s*<\/div>/g;
    let m;
    while ((m = rowRe.exec(part))) {
      const label = clean(m[1]);
      const k = keys.find(([re]) => re.test(label));
      if (!k) continue;
      const strong = /^\s*<p>\s*<strong>([\s\S]*?)<\/strong>\s*<\/p>/i.exec(m[2]);
      const text = clean(strong ? m[2].slice(strong[0].length) : m[2]);
      day[k[1]] = strong ? { title: clean(strong[1]), text } : text;
    }
    if (day.date) days.push(day);
  }
  const om = /class="forecast-area--planning-outlook"[^>]*>\s*<h3>[\s\S]*?<\/h3>([\s\S]*?)<\/div>/.exec(h);
  const outlook = om ? clean(om[1]) : null;
  return { updated, outlook, days };
}

function reply(body, status, cdnSeconds) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=600",
      "netlify-cdn-cache-control": `public, s-maxage=${cdnSeconds}, durable`,
    },
  });
}

export const config = { path: "/api/mwis" };
