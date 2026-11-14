(() => {
  "use strict";

  const E = window.ForexEngine;
  const fxStreetFeed = "https://www.fxstreet.com/rss/news";
  const forexFactoryFeed = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
  const rssConverter = "https://api.rss2json.com/v1/api.json?rss_url=";
  const publicFeedRelay = "https://proxy.cors.dev/";
  const articleDate = /(?:Z|[+-]\d{2}:?\d{2}|GMT|UTC)$/i;
  const text = (value, limit = 260) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
  const safeURL = raw => {
    try {
      const url = new URL(raw);
      return url.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
    } catch { return null; }
  };

  async function read(url, format = "text", timeout = 7200) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeout);
    try {
      const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: abort.signal });
      if (!response.ok) {
        const error = Error("Source returned HTTP " + response.status + ".");
        error.status = response.status;
        throw error;
      }
      const limit = 1_600_000;
      if (Number(response.headers.get("content-length")) > limit) throw Error("The source response is too large.");
      const reader = response.body?.getReader();
      if (!reader) throw Error("The source returned an empty response.");
      const decoder = new TextDecoder();
      const chunks = [];
      let bytes = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > limit) { await reader.cancel(); throw Error("The source response is too large."); }
          chunks.push(decoder.decode(chunk.value, { stream: true }));
        }
      } finally { reader.releaseLock(); }
      chunks.push(decoder.decode());
      const raw = chunks.join("");
      return format === "json" ? JSON.parse(raw) : raw;
    } finally { clearTimeout(timer); }
  }

  async function clock() {
    const endpoints = [
      { name: "UTC Time internet clock", url: "https://utctime.app/api/now",
        timestamp: data => Date.parse(data.utc_iso || data.utc_rfc3339 || "") },
      { name: "TimeAPI internet clock", url: "https://timeapi.io/api/Time/current/zone?timeZone=UTC",
        timestamp: data => Date.parse(/Z$/i.test(data.dateTime || "") ? data.dateTime : (data.dateTime || "") + "Z") },
      { name: "World Time API internet clock", url: "https://gateway.timeapi.world/timezone/Etc/UTC",
        timestamp: data => Date.parse(data.utc_datetime || "") }
    ];
    for (const { name, url, timestamp } of endpoints) {
      try {
        const urlWithNonce = new URL(url);
        urlWithNonce.searchParams.set("_", Math.random().toString(36).slice(2));
        const data = await read(urlWithNonce.href, "json", 2800);
        const now = timestamp(data);
        if (!Number.isFinite(now) || now < Date.UTC(2024, 0, 1)) throw Error("Invalid internet time.");
        return { now, source: name, measured: performance.now() };
      } catch { /* Continue to the next internet clock. */ }
    }
    throw Error("Internet time is unavailable. Reconnect and select Show analysis again.");
  }

  function fxItem(title, date, link) {
    const at = Date.parse(date);
    const url = safeURL(link);
    return { title: text(title), at, kind: "headline", source: "FXStreet",
      url: url && (url.hostname === "fxstreet.com" || url.hostname.endsWith(".fxstreet.com"))
        ? url.href : "https://www.fxstreet.com/news" };
  }

  function parseRSS(raw) {
    const xml = new DOMParser().parseFromString(raw, "text/xml");
    if (xml.querySelector("parsererror")) throw Error("Invalid RSS format.");
    const nodeText = (node, selectors) => [...node.children]
      .find(child => selectors.includes(child.localName))?.textContent?.trim() || "";
    return [...xml.querySelectorAll("item, entry")].slice(0, 120).map(node => fxItem(nodeText(node, ["title"]),
      nodeText(node, ["pubDate", "published", "updated", "date"]),
      node.querySelector("link")?.getAttribute("href") || nodeText(node, ["link"])));
  }

  function headlines(items) {
    const valid = items.filter(item => item.title && Number.isFinite(item.at));
    if (!valid.length) throw Error("The feed has no readable, timestamped headlines.");
    return valid;
  }

  async function fxStreet() {
    try { return headlines(parseRSS(await read(fxStreetFeed, "text", 2500))); }
    catch (error) { if (error.status === 429) throw error; }
    try { return headlines(parseRSS(await read(publicFeedRelay + fxStreetFeed, "text", 3600))); }
    catch (error) { if (error.status === 429) throw error; }
    const json = await read(rssConverter + encodeURIComponent(fxStreetFeed), "json", 3800);
    if (!Array.isArray(json.items)) throw Error("The feed converter could not read the RSS.");
    return headlines(json.items.slice(0, 120).map(item => fxItem(item.title,
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(item.pubDate) ? item.pubDate.replace(" ", "T") + "Z" : item.pubDate, item.link)));
  }

  let weekly;
  function forexFactory() {
    const now = performance.now();
    if (weekly && now < weekly.expires) return weekly.data;
    const data = (async () => {
      let rows;
      try { rows = await read(forexFactoryFeed, "json", 2500); }
      catch (error) {
        if (error.status === 429) throw error;
        rows = await read(publicFeedRelay + forexFactoryFeed, "json");
      }
      if (!Array.isArray(rows)) throw Error("The calendar export has an unexpected format.");
      const items = E.calendar(rows.slice(0, 400));
      if (rows.length && !items.length) throw Error("The calendar export has no readable event times.");
      return items;
    })();
    weekly = { expires: now + 3_600_000, data };
    data.catch(() => { if (weekly?.data === data) weekly.expires = now + 300_000; });
    return data;
  }

  function attribute(tag, name) {
    const match = tag.match(new RegExp("(?:^|\\s)" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
    return match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
  }
  function decodeEntities(value) {
    // Parse only encoded entities and text. The document never receives remote markup.
    const entityText = value.replace(/[<>]/g, character => character === "<" ? "&lt;" : "&gt;");
    return new DOMParser().parseFromString("<body>" + entityText, "text/html").body.textContent;
  }
  async function article(raw) {
    const url = safeURL(raw);
    if (!url) throw Error("Use a public HTTPS link.");
    const head = (await read(url.href)).split(/<\/head\s*>/i, 1)[0];
    const metadata = new Map();
    for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
      const key = (attribute(tag, "property") || attribute(tag, "name") || attribute(tag, "itemprop")).toLowerCase();
      if (key) metadata.set(key, attribute(tag, "content"));
    }
    const title = text(decodeEntities(metadata.get("og:title") || head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || ""));
    const date = metadata.get("article:published_time") || metadata.get("datepublished")
      || head.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1] || "";
    const at = articleDate.test(date) ? Date.parse(date) : NaN;
    if (!title || !Number.isFinite(at)) throw Error("The link has no readable title and publication time.");
    return [{ title, at, url: url.href, source: url.hostname, kind: "headline", manual: true }];
  }

  const indexedNewsURL = "https://api.gdeltproject.org/api/v2/doc/doc";
  const publishers = { "fxstreet.com": "FXStreet", "forexfactory.com": "Forex Factory", "reuters.com": "Reuters",
    "cnbc.com": "CNBC", "marketwatch.com": "MarketWatch" };
  const indexedCache = new Map();
  let lastIndexRequest = -Infinity;
  function indexedNews(symbol) {
    const now = performance.now(), prior = indexedCache.get(symbol);
    if (prior?.until > now) return prior.result;
    if (now - lastIndexRequest < 5000) return Promise.reject(Error("The news index is cooling down."));
    lastIndexRequest = now;
    const base = symbol.slice(0, 3), quote = symbol.slice(3);
    const terms = [base, quote, ...E.marketTerms(base).slice(0, 6), ...E.marketTerms(quote).slice(0, 6),
      symbol, E.display(symbol)];
    const query = "(" + [...new Set(terms.map(term => term.toLowerCase()))].map(term => '"' + term + '"').join(" OR ") + ")";
    const url = new URL(indexedNewsURL);
    url.search = new URLSearchParams({ query: query + " (" + Object.keys(publishers).map(domain => "domain:" + domain).join(" OR ")
      + ") sourcelang:english", mode: "ArtList", format: "json", maxrecords: "75", timespan: "72h", sort: "datedesc" });
    const result = read(url.href, "json", 6500).then(json => {
      if (!Array.isArray(json?.articles)) throw Error("The index returned no article list.");
      return json.articles.slice(0, 75).flatMap(row => {
        const articleURL = safeURL(row.url);
        const domain = articleURL && Object.keys(publishers).find(host => articleURL.hostname === host || articleURL.hostname.endsWith("." + host));
        const date = String(row.seendate || "").match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/);
        const at = date ? Date.parse(date.slice(1, 4).join("-") + "T" + date.slice(4).join(":") + "Z") : NaN;
        const title = text(row.title);
        return domain && Number.isFinite(at) && title ? [{ title, at, url: articleURL.href, kind: "headline",
          source: publishers[domain], via: "GDELT", indexed: true }] : [];
      });
    });
    indexedCache.set(symbol, { result, until: now + 600_000 });
    result.catch(() => { if (indexedCache.get(symbol)?.result === result) indexedCache.get(symbol).until = now + 60_000; });
    if (indexedCache.size > 8) indexedCache.delete(indexedCache.keys().next().value);
    return result;
  }

  const treasuryBase = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates";
  const treasuryLink = treasuryBase + "/TextView?type=daily_treasury_yield_curve";
  const blsLink = "https://www.bls.gov/cpi/";
  const ecbLink = "https://data.ecb.europa.eu/data/datasets/FM/FM.B.U2.EUR.4F.KR.DFR.LEV";
  const canadaLink = "https://www.bankofcanada.ca/core-functions/monetary-policy/key-interest-rate/";
  const percent = value => Number.isFinite(value) ? value.toFixed(2) + "%" : "";
  const signed = value => (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value);
  const monthName = value => new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(Date.parse(value + "-01T00:00:00Z"));
  const dated = (name, at, reading, source, url) => ({ name, at, reading, source, url });

  function rateRows(rows, end) {
    return rows.filter(row => /^\d{4}-\d\d-\d\d$/.test(row.date) && row.date <= end &&
      row.value != null && row.value !== "" && Number.isFinite(Number(row.value)))
      .sort((a, b) => b.date.localeCompare(a.date)).map(row => ({ ...row, value: Number(row.value) }));
  }
  function marketMonth(date) { return date.slice(0, 7).replace("-", ""); }
  async function treasury(cutoff) {
    const marketDate = E.local(cutoff, "America/New_York");
    const end = marketDate.slice(11, 16) >= "18:00" ? marketDate.slice(0, 10)
      : new Date(Date.parse(marketDate.slice(0, 10)) - E.DAY).toISOString().slice(0, 10);
    async function month(date) {
      const raw = await read(treasuryBase + "/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=" + marketMonth(date),
        "text", 5200);
      const xml = new DOMParser().parseFromString(raw, "text/xml");
      const field = (node, name) => node.getElementsByTagNameNS("*", name)[0]?.textContent?.trim();
      return [...xml.getElementsByTagNameNS("*", "properties")].map(node => ({
        date: field(node, "NEW_DATE")?.slice(0, 10), value: field(node, "BC_10YEAR")
      }));
    }
    let rows = rateRows(await month(end), end);
    if (rows.length < 2 && Number(end.slice(8)) <= 8) {
      const earlier = new Date(Date.parse(end.slice(0, 7) + "-01") - E.DAY).toISOString().slice(0, 10);
      rows = rateRows([...rows, ...await month(earlier).catch(() => [])], end);
    }
    if (!rows.length || Date.parse(end) - Date.parse(rows[0].date) > 10 * E.DAY) throw Error("Recent Treasury observations are unavailable.");
    rows = rows.filter((row, i) => i === 0 || row.date !== rows[i - 1].date);
    const [last, prior] = rows;
    const change = prior ? Math.round((last.value - prior.value) * 100) : null;
    const description = change === null ? percent(last.value) : percent(last.value) + " (" + signed(change) + " bp vs " + prior.date + ")";
    return { ...dated("U.S. 10-year Treasury yield", last.date, description, "U.S. Treasury", treasuryLink), change };
  }
  async function inflation(cutoff) {
    const json = await read("https://api.bls.gov/publicAPI/v2/timeseries/data/CUUR0000SA0", "json", 5200);
    const rows = json.Results?.series?.find(series => series.seriesID === "CUUR0000SA0")?.data;
    if (!Array.isArray(rows)) throw Error("CPI series unavailable.");
    const asOf = new Date(cutoff).toISOString().slice(0, 7);
    const index = new Map(rows.filter(row => /^\d{4}$/.test(row.year) && /^M(0[1-9]|1[0-2])$/.test(row.period) && E.price(row.value))
      .map(row => [row.year + "-" + row.period.slice(1), Number(row.value)]));
    const last = [...index.keys()].filter(date => date < asOf).sort().at(-1);
    const previous = last && index.get((Number(last.slice(0, 4)) - 1) + last.slice(4));
    if (!previous) throw Error("Comparable CPI observations unavailable.");
    return dated("U.S. CPI inflation, year over year", monthName(last), percent(100 * (index.get(last) / previous - 1)),
      "U.S. Bureau of Labor Statistics", blsLink);
  }
  async function ecb(cutoff) {
    const raw = await read("https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV?lastNObservations=2&format=csvdata",
      "text", 5200);
    const [last] = rateRows(E.csv(raw).map(row => ({ date: row.timeperiod, value: row.obsvalue })),
      E.local(cutoff, "Europe/Berlin").slice(0, 10));
    if (!last) throw Error("ECB deposit rates unavailable.");
    return dated("ECB deposit facility rate", last.date, percent(last.value), "European Central Bank", ecbLink);
  }
  async function bankOfCanada(cutoff) {
    const json = await read("https://www.bankofcanada.ca/valet/observations/V39079/json?recent=3", "json", 5200);
    const [last] = rateRows((json.observations || []).map(row => ({ date: row.d, value: row.V39079?.v })),
      E.local(cutoff, "America/Toronto").slice(0, 10));
    if (!last) throw Error("Bank of Canada policy rates unavailable.");
    return dated("Bank of Canada policy rate", last.date, percent(last.value), "Bank of Canada", canadaLink);
  }

  const macroSources = [
    { leg: "USD", name: "U.S. Treasury", read: treasury }, { leg: "USD", name: "U.S. Bureau of Labor Statistics", read: inflation },
    { leg: "EUR", name: "European Central Bank", read: ecb }, { leg: "CAD", name: "Bank of Canada", read: bankOfCanada }
  ];
  const macroCache = new Map();
  function macro(symbol, cutoff) {
    const legs = [symbol.slice(0, 3), symbol.slice(3)];
    const jobs = macroSources.filter(source => legs.includes(source.leg));
    return Promise.all(jobs.map(async source => {
      const now = performance.now(), prior = macroCache.get(source.name);
      try {
        if (prior?.until > now) return { ok: true, name: source.name, fact: await prior.result };
        const result = source.read(cutoff);
        macroCache.set(source.name, { until: now + 600_000, result });
        return { ok: true, name: source.name, fact: await result };
      } catch {
        macroCache.delete(source.name);
        return { ok: false, name: source.name };
      }
    }));
  }

  async function context({ symbol, cutoff, session }, feeds) {
    const directHeadlines = E.relevant(feeds.items.filter(item => item.source === "FXStreet" && item.kind === "headline"),
      symbol, cutoff, session);
    const [indexed, official] = await Promise.allSettled([
      directHeadlines.length ? Promise.resolve(null) : indexedNews(symbol),
      macro(symbol, cutoff)
    ]);
    const extra = indexed.status === "fulfilled" ? indexed.value : [];
    const indexStatus = indexed.status === "rejected" ? { name: "GDELT news index", ok: false, message: "Indexed headlines unavailable." }
      : extra === null ? null : { name: "GDELT news index", ok: true };
    return { items: [...feeds.items, ...(extra || [])], sources: [...feeds.sources, ...(indexStatus ? [indexStatus] : [])],
      official: official.status === "fulfilled" ? official.value : [] };
  }

  async function news(urls) {
    const jobs = [
      { name: "FXStreet", promise: fxStreet(), failure: "Live headlines unavailable." },
      { name: "Forex Factory", promise: forexFactory(), failure: "Live calendar unavailable." },
      ...urls.map(raw => ({
        name: safeURL(raw)?.hostname || "Extra news link",
        promise: article(raw), failure: "Could not read the link. You can add the headline below."
      }))
    ];
    const results = await Promise.allSettled(jobs.map(job => job.promise));
    const items = [];
    const sources = results.map((result, index) => {
      const { name, failure } = jobs[index];
      if (result.status === "rejected") return { name, ok: false, message: failure };
      items.push(...result.value);
      return { name, ok: true, latest: Math.max(0, ...result.value.map(item => item.at)) };
    });
    return { items, sources };
  }

  window.ForexWeb = Object.freeze({ clock, news, context });
})();
