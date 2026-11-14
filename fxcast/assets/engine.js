(function (root) {
  "use strict";
  const HOUR = 3600000, DAY = 24 * HOUR;
  const frames = ["M15", "H1", "H4", "D1", "W1"];
  const fields = ["open", "high", "low", "close"];
  const weights = { M15: .08, H1: .15, H4: .21, D1: .32, W1: .24 };
  const terms = {
    XAU: "gold|bullion|xau", XAG: "silver|xag", XPT: "platinum|xpt",
    USD: "usd|u[.]?s[.]? dollar|dollar index|greenback|dxy|fed|fomc|federal reserve|nonfarm|u[.]?s[.]? (?:cpi|yields?|treasury|jobs|inflation)",
    EUR: "eur|euro|eurozone|ecb|lagarde|european central bank",
    GBP: "gbp|sterling|british pound|boe|bank of england|uk (?:cpi|inflation|gdp|jobs)",
    JPY: "jpy|yen|boj|bank of japan|japan", CHF: "chf|swiss franc|snb|swiss national bank",
    AUD: "aud|aussie|australian dollar|rba|reserve bank of australia", NZD: "nzd|kiwi|new zealand dollar|rbnz",
    CAD: "cad|loonie|canadian dollar|boc|bank of canada", CNH: "cnh|yuan|pboc|china", CNY: "cny|yuan|pboc|china",
    SGD: "sgd|singapore dollar", HKD: "hkd|hong kong dollar", MXN: "mxn|mexican peso|banxico",
    ZAR: "zar|south african rand", TRY: "try|turkish lira|tcmb", SEK: "sek|krona|riksbank",
    NOK: "nok|krone|norges bank", PLN: "pln|zloty", DKK: "dkk|danish krone", INR: "inr|indian rupee|rbi",
    HUF: "huf|forint", CZK: "czk|koruna"
  };
  const timeFormatters = new Map();

  function symbol(input) {
    const code = String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    return terms[code.slice(0, 3)] && terms[code.slice(3)] && code.slice(0, 3) !== code.slice(3) ? code : "";
  }
  const display = input => { const code = symbol(input); return code ? code.slice(0, 3) + "/" + code.slice(3) : ""; };
  const decimals = input => /^XA[UP]/.test(symbol(input)) || symbol(input).startsWith("XPT") ? 2 : /^XAG|JPY$/.test(symbol(input)) ? 3 : 5;
  function price(value) {
    if (typeof value === "string" && !/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
    if (typeof value !== "string" && typeof value !== "number") return null;
    const n = Number(String(value).replace(/,/g, ""));
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const valid = bar => !!bar && fields.every(key => price(bar[key]) !== null) && price(bar.high) >= Math.max(price(bar.open), price(bar.close))
    && price(bar.low) <= Math.min(price(bar.open), price(bar.close));
  function candleExtremes(bar) {
    const high = price(bar?.high), low = price(bar?.low);
    if (high === null || low === null || high <= low) return null;
    const body = [bar.open, bar.close].filter(value => value != null && value !== "").map(price);
    return body.every(value => value !== null && value >= low && value <= high) ? { high, low, source: bar.source } : null;
  }
  const frame = input => /^(?:M(?:[1-9]|[1-5]\d)|H(?:[1-9]|1\d|2[0-3])|D1|W1)$/.test(String(input).toUpperCase()) ? String(input).toUpperCase() : "";
  const duration = tf => tf.startsWith("M") ? Number(tf.slice(1)) * 60000 : tf.startsWith("H") ? Number(tf.slice(1)) * HOUR : 0;

  function local(ms, zone) {
    if (!timeFormatters.has(zone)) timeFormatters.set(zone, new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }));
    const p = Object.fromEntries(timeFormatters.get(zone).formatToParts(ms).map(item => [item.type, item.value]));
    return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":" + p.second;
  }
  function time(value, zone) {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    const text = String(value || "").trim().replace(/^(\d{4})\.(\d{2})\.(\d{2})/, "$1-$2-$3").replace(" ", "T");
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) return Date.parse(text);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(text)) return NaN;
    const target = text.length === 16 ? text + ":00" : text;
    const utc = Date.parse(target + "Z");
    if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 19) !== target) return NaN;
    let guess = utc;
    for (let i = 0; i < 4; i++) {
      const rendered = local(guess, zone);
      if (rendered === target) return guess;
      guess += utc - Date.parse(rendered + "Z");
    }
    return NaN;
  }
  function datePlus(date, days) {
    return new Date(Date.parse(date + "T00:00:00Z") + DAY * days).toISOString().slice(0, 10);
  }
  function sessionFor(date, zone, rollover) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(rollover)) return null;
    const d = new Date(date + "T00:00:00Z");
    if (!Number.isFinite(d.valueOf()) || d.toISOString().slice(0, 10) !== date || [0, 6].includes(d.getUTCDay())) return null;
    const midnight = rollover === "00:00";
    const start = time(datePlus(date, midnight ? 0 : -1) + "T" + rollover, zone);
    const end = time(datePlus(date, midnight ? 1 : 0) + "T" + rollover, zone);
    return Number.isFinite(start) && Number.isFinite(end) ? { start, end, date, zone, rollover } : null;
  }
  function nextSession(cutoff, zone, rollover) {
    const date = local(cutoff, zone).slice(0, 10);
    for (let i = 0; i < 8; i++) {
      const result = sessionFor(datePlus(date, i), zone, rollover);
      if (result && result.start > cutoff) return result;
    }
    throw Error("Set a valid broker rollover and trading date.");
  }
  function frameTime(value, zone) {
    const text = String(value || "").trim();
    return /^\d{4}[-.]\d{2}[-.]\d{2}[ T]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?$/i.test(text) ? time(text, zone) : NaN;
  }
  function endOf(bar, tf, zone) {
    if (duration(tf)) return bar.time + duration(tf);
    const start = local(bar.time, zone);
    return time(datePlus(start.slice(0, 10), tf === "W1" ? 7 : 1) + start.slice(10), zone);
  }
  const completed = (bars, tf, cutoff, zone) => (bars || []).filter(bar =>
    bar.complete !== false && valid(bar) && Number.isFinite(bar.time) && endOf(bar, tf, zone) <= cutoff).sort((a, b) => a.time - b.time);

  function split(line, delimiter) {
    if (delimiter === "\t") return line.split("\t");
    const cells = [];
    let cell = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && quoted && line[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = !quoted;
      else if (ch === delimiter && !quoted) { cells.push(cell); cell = ""; }
      else cell += ch;
    }
    return [...cells, cell];
  }
  function csv(raw) {
    const lines = String(raw).replace(/^\uFEFF/, "").trim().split(/\r?\n/).filter(line => line.trim());
    if (lines.length < 2) throw Error("The file needs a header and at least one data row.");
    const d = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
    const headers = split(lines.shift(), d).map(value => value.toLowerCase().replace(/[^a-z0-9]/g, ""));
    return lines.map(line => Object.fromEntries(split(line, d).slice(0, headers.length).map((cell, index) => [headers[index], cell.trim()])));
  }
  function brokerCSV(raw, tf, setup) {
    const unique = new Map();
    let skipped = 0;
    for (const row of csv(raw)) {
      if ((row.symbol || row.instrument) && symbol(row.symbol || row.instrument) !== setup.symbol) throw Error("The file contains a different symbol.");
      if (row.timeframe && frame(row.timeframe) !== tf) throw Error("The file contains a different timeframe.");
      let stamp = row.timestamp || row.datetime || row.utctime || row.time;
      if (row.date) stamp = row.date + (row.time ? "T" + row.time : "");
      if (tf === "D1" && /^\d{4}[-.]\d{2}[-.]\d{2}$/.test(stamp || "")) stamp += "T" + setup.rollover;
      const bar = { time: time(stamp, setup.zone), complete: !/^(?:0|false|no)$/i.test(row.complete || "") };
      for (const key of fields) bar[key] = price(row[key]);
      if (!Number.isFinite(bar.time) || !valid(bar)) { skipped++; continue; }
      const prior = unique.get(bar.time);
      if (prior && fields.some(key => prior[key] !== bar[key])) throw Error("Conflicting OHLC at the same bar time.");
      unique.set(bar.time, bar);
    }
    if (!unique.size) throw Error("No valid bars. Include each bar's start time and OHLC.");
    return { bars: [...unique.values()].sort((a, b) => a.time - b.time).slice(-4000), skipped };
  }
  function ranges(bars, cutoff, zone, digits) {
    const daily = completed(bars.D1, "D1", cutoff, zone).map(bar => ({ ...bar, end: endOf(bar, "D1", zone) }));
    const tick = 10 ** -digits * 1.01;
    let count = 0;
    for (const [tf, series] of Object.entries(bars)) {
      if (!duration(tf)) continue;
      let index = 0;
      for (const bar of completed(series, tf, cutoff, zone)) {
        while (index < daily.length && daily[index].end <= bar.time) index++;
        const day = daily[index];
        if (!day || bar.time < day.time || endOf(bar, tf, zone) > day.end) continue;
        count++;
        if (bar.high > day.high + tick || bar.low < day.low - tick) return { count, issue: tf + " wick falls outside D1 high and low at " + local(bar.time, zone).replace("T", " ") + "." };
      }
    }
    return { count };
  }
  function calendar(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.map(row => {
      const stamp = String(row.timestamp || row.datetime || [row.date, row.time].filter(Boolean).join(" "));
      return { title: String(row.title || row.event || "").trim(), currency: String(row.country || row.currency || "").toUpperCase(),
        at: /(?:Z|[+-]\d{2}:?\d{2}|GMT|UTC)$/i.test(stamp) ? Date.parse(stamp) : NaN,
        kind: "event", impact: String(row.impact || "").toLowerCase(), forecast: row.forecast, previous: row.previous,
        source: "Forex Factory", url: "https://www.forexfactory.com/calendar" };
    }).filter(item => item.title && Number.isFinite(item.at));
  }
  function relevant(items, code, cutoff, session) {
    const legs = [code.slice(0, 3), code.slice(3)];
    const pattern = new RegExp("\\b(?:" + legs.map(leg => terms[leg]).join("|") + ")\\b", "i");
    const seen = new Set();
    return items.filter(item => {
      if (!item?.title || !Number.isFinite(item.at) || item.instrument && item.instrument !== code) return false;
      if (item.kind === "event" && /holiday/i.test(item.impact || "")) return false;
      if (!(item.manual || item.instrument || legs.includes(item.currency) || pattern.test(item.title) || item.title.toUpperCase().replace(/[^A-Z]/g, "").includes(code))) return false;
      if (item.kind === "event" ? item.at <= cutoff || item.at >= session.end : item.at > cutoff || item.at < cutoff - 3 * DAY) return false;
      const key = item.title.toLowerCase().replace(/\W+/g, " ") + (item.kind === "event" ? item.at : "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(item => ({ ...item, inSession: item.kind === "event" && item.at >= session.start }))
      .sort((a, b) => Number(b.inSession && b.impact === "high") - Number(a.inSession && a.impact === "high")
        || Number(b.inSession) - Number(a.inSession) || b.at - a.at).slice(0, 12);
  }
  function headlineSignals(news, code) {
    const a = new RegExp("\\b(?:" + terms[code.slice(0, 3)] + ")\\b", "i");
    const b = new RegExp("\\b(?:" + terms[code.slice(3)] + ")\\b", "i");
    const base = code.slice(0, 3), quote = code.slice(3);
    const pairPattern = new RegExp("\\b" + base + "[\\s/_-]*" + quote + "\\b", "i");
    const inversePattern = new RegExp("\\b" + quote + "[\\s/_-]*" + base + "\\b", "i");
    return news.filter(item => item.kind !== "event").slice(0, 6).map(item => {
      if (item.bias === "up" || item.bias === "down") return { ...item, direction: item.bias, reason: "Your directional assessment" };
      if (item.bias === "neutral") return { ...item, direction: "neutral" };
      const first = item.title.split(/\b(?:as|after|amid|while)\b/i)[0];
      const move = first.match(/\b(gains?|rallies|rises?|climbs?|strengthens?|jumps?|falls?|slips?|sinks?|weakens?|drops?|slides?)\b/i);
      if (!move || /\b(?:could|may|might|should|will|would|expected|forecast|risks?|eyes|set to|not)\b/i.test(first)) {
        return { ...item, direction: "neutral" };
      }
      const subject = first.slice(0, move.index).trim();
      const up = /^(?:gain|rall|ris|climb|strengthen|jump)/i.test(move[0]);
      // Prefer an explicit pair. For single legs use currency names as subjects, not central banks or yields.
      const proxy = /\b(?:yield|yields|bonds?|inflation|stocks?|rates?|futures|exports?|imports?|jobs|cpi|pmi|gdp|unemployment|fed|fomc|ecb|boe|boj|snb|rba|rbnz|boc|reserve bank|central bank|bank of|federal reserve)\b/i;
      let direction, reason;
      if (pairPattern.test(subject)) { direction = up ? "up" : "down"; reason = "The headline describes the pair moving"; }
      else if (inversePattern.test(subject)) { direction = up ? "down" : "up"; reason = "The headline describes the inverse pair moving"; }
      else if (!proxy.test(subject) && a.test(subject) !== b.test(subject)) {
        const baseMoves = a.test(subject);
        direction = up === baseMoves ? "up" : "down";
        reason = (baseMoves ? base : quote) + (up ? " strength" : " weakness") + " reported in the headline";
      }
      return { ...item, direction: direction || "neutral", reason };
    });
  }
  const median = items => { const s = [...items].sort((a, b) => a - b); const i = Math.floor(s.length / 2); return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };

  function readScreenshots(rows, { cutoff, zone, requireObservation = false }) {
    const readable = rows.map(row => {
      const code = symbol(row.seenSymbol);
      const tf = frame(row.seenFrame);
      const printed = String(row.seenSymbol || "").trim();
      const ticker = code && /^[A-Za-z]{3}(?:[\/_-]?[A-Za-z]{3})[A-Za-z0-9._-]*$/.test(printed) ? printed : display(code);
      return { row, code, tf, ticker };
    });
    const known = readable.filter(item => item.code);
    if (!known.length) throw Error("The symbol was unreadable. Add a clearer screenshot with the chart header visible.");
    const tickers = new Set(known.map(item => item.ticker.toUpperCase().replace(/[\/_-]/g, "")));
    if (new Set(known.map(item => item.code)).size !== 1 || tickers.size !== 1) {
      throw Error("These screenshots show different symbols or broker tickers. Use one instrument per analysis.");
    }
    const notes = [];
    const readings = [];
    for (const { row, code, tf, ticker } of readable) {
      if (!code || !tf) {
        notes.push("One screenshot was skipped because its symbol or timeframe could not be verified.");
        continue;
      }
      const observed = frameTime(row.observed || row.visibleTime, zone);
      if (requireObservation && !Number.isFinite(observed)) {
        notes.push(tf + " was skipped because the historical cutoff needs a verified observation time.");
        continue;
      }
      if (Number.isFinite(observed) && observed > cutoff) {
        notes.push(tf + " was skipped because its observation is after the analysis cutoff.");
        continue;
      }
      const data = row.bar;
      const extremes = candleExtremes(data);
      let bar = null;
      if (valid(data) || extremes) {
        const stamp = frameTime(data.start, zone);
        if (Number.isFinite(stamp) && stamp > cutoff) {
          notes.push(tf + " was skipped because its displayed candle starts after the analysis cutoff.");
          continue;
        }
        if (Number.isFinite(stamp) && Number.isFinite(observed) && observed < stamp) {
          notes.push(tf + " was skipped because its observation precedes the displayed candle.");
          continue;
        }
        if (valid(data)) {
          bar = { time: Number.isFinite(stamp) ? stamp : null, status: data.status || "unknown",
            ...Object.fromEntries(fields.map(key => [key, price(data[key])])) };
          bar.complete = bar.status === "closed" && bar.time !== null && endOf(bar, tf, zone) <= cutoff;
        }
      } else if (data && !extremes && fields.some(key => data[key])) {
        notes.push(tf + " OHLC was inconsistent or incomplete. The app skipped those candle values.");
      }
      const printedPrice = price(row.visiblePrice) ? row.visiblePrice : (bar || extremes ? data.close : "");
      const digits = Math.max(0, ...[printedPrice, ...(bar || extremes ? fields.map(key => data[key]) : [])]
        .filter(value => price(value)).map(value => String(value).trim().split(".")[1]?.length || 0));
      const value = price(printedPrice);
      const signed = raw => raw !== "" && raw !== null && raw !== undefined && Number.isFinite(Number(raw)) ? Number(raw) : null;
      readings.push({ id: row.id, tf, ticker, bar, extremes, observed: Number.isFinite(observed) ? observed : null, digits, value,
        trend: row.trend, support: price(row.support), resistance: price(row.resistance), dailyRange: price(row.dailyRange),
        momentum: price(row.momentum), macd: signed(row.macd), macdSignal: signed(row.macdSignal) });
    }
    const ordered = readings.filter(row => row.value).sort((a, b) => {
      if (a.observed !== b.observed) return (b.observed ?? -Infinity) - (a.observed ?? -Infinity);
      const step = row => duration(row.tf) || (row.tf === "W1" ? 7 * DAY : DAY);
      return step(a) - step(b);
    });
    const recent = ordered[0];
    if (!recent) throw Error(requireObservation
      ? "Historical analysis needs a screenshot with a verified observation time at or before the cutoff. Use internet time for a current forecast."
      : "A reference price was unreadable. Keep the current-price label or OHLC row visible and try again.");
    const digits = Math.min(8, Math.max(...ordered.map(row => row.digits)));
    const daily = readings.filter(row => row.tf === "D1" && row.bar);
    const tolerance = 1.01 * 10 ** -digits;
    let checked = 0;
    for (const lower of readings) {
      if (!duration(lower.tf) || !Number.isFinite(lower.bar?.time)) continue;
      const day = daily.find(row => Number.isFinite(row.bar.time) && lower.bar.time >= row.bar.time &&
        endOf(lower.bar, lower.tf, zone) <= endOf(row.bar, "D1", zone) &&
        (row.bar.complete || lower.observed !== null && row.observed !== null && lower.observed <= row.observed));
      if (!day) continue;
      checked++;
      if (lower.bar.high > day.bar.high + tolerance || lower.bar.low < day.bar.low - tolerance) {
        throw Error(lower.tf + " candle exceeds the matching D1 high or low. Upload consistent screenshots from the same broker.");
      }
    }
    const dailyRange = readings.find(row => row.tf === "D1" && row.dailyRange)?.dailyRange;
    const validRange = value => value >= 8 * 10 ** -digits && value < recent.value / 2;
    const usableExtremes = row => row.extremes && (row.bar ||
      recent.value >= row.extremes.low * .95 && recent.value <= row.extremes.high * 1.05);
    const extremesRank = row => row.bar ? 2 : row.extremes.source === "price-scale" ? 0 : 1;
    const d1 = readings.filter(row => row.tf === "D1" && usableExtremes(row) &&
      validRange(row.extremes.high - row.extremes.low)).sort((a, b) => extremesRank(b) - extremesRank(a))[0];
    const d1Span = d1 ? d1.extremes.high - d1.extremes.low : 0;
    const scaled = readings.filter(row => usableExtremes(row) && (row.tf === "W1" || duration(row.tf)))
      .map(row => {
        const span = row.tf === "W1" ? 5 * DAY : duration(row.tf);
        return { tf: row.tf, span, range: (row.extremes.high - row.extremes.low) * Math.sqrt(DAY / span), rank: extremesRank(row) };
      }).filter(row => validRange(row.range)).sort((a, b) => b.span - a.span)[0];
    let range, rangeLabel;
    if (validRange(dailyRange)) {
      range = validRange(d1Span) ? Math.max(dailyRange, d1Span) : dailyRange;
      rangeLabel = "Estimated from D1 screenshot";
    } else if (validRange(d1Span)) {
      range = d1Span;
      rangeLabel = d1.bar?.complete ? "One completed D1 candle" : d1.bar?.status === "forming" ? "Forming D1 range, provisional"
        : d1.bar ? "Displayed D1 range, provisional" : d1.extremes.source === "price-scale"
          ? "Estimated from the D1 price scale, provisional" : "Visible D1 high and low, provisional";
    } else if (scaled) {
      range = scaled.range;
      rangeLabel = scaled.rank === 2 ? "Scaled from one " + scaled.tf + " candle, provisional"
        : scaled.rank === 1 ? "Scaled from " + scaled.tf + " high and low, provisional"
          : "Estimated from the " + scaled.tf + " price scale, provisional";
    }
    if (recent.observed === null) notes.push("The reference screenshot capture time was unreadable.");
    if (recent.observed === null && Number.isFinite(recent.bar?.time) &&
        cutoff - endOf(recent.bar, recent.tf, zone) > 2 * HOUR) {
      notes.push("The displayed " + recent.tf + " candle ended more than two hours before analysis.");
    }
    return { symbol: known[0].code, ticker: recent.ticker, digits, readings, range, rangeLabel, notes, checked,
      quote: { value: recent.value, time: recent.observed, source: recent.tf + " screenshot" } };
  }

  function analyzeEvidence({ readings, history, items, code, cutoff, session, trend }) {
    let weighted = 0, weightSum = 0;
    const trends = [];
    const indicators = [];
    const chartSignals = [];
    const available = [...new Set([...frames, ...Object.keys(history), ...readings.map(row => row.tf)])];
    for (const tf of available) {
      const recent = (history[tf] || []).slice(-6);
      const size = median(recent.map(bar => bar.high - bar.low));
      const reading = readings.filter(row => row.tf === tf)
        .sort((a, b) => (b.observed ?? -Infinity) - (a.observed ?? -Infinity))[0];
      const trend = ({ up: .75, down: -.75, sideways: 0 })[reading?.trend] ?? null;
      const momentum = Number.isFinite(reading?.momentum) ? Math.sign(reading.momentum - 100) : null;
      const macd = Number.isFinite(reading?.macd) ? Math.sign(reading.macd) : null;
      const relative = macd !== null && Number.isFinite(reading?.macdSignal) ? Math.sign(reading.macd - reading.macdSignal) : null;
      if ([momentum, macd, relative].some(value => value !== null)) indicators.push({ tf, momentum: reading.momentum, macd: reading.macd,
        macdSignal: reading.macdSignal, provisional: !reading.bar?.complete });
      const votes = [[trend, .45], [momentum, .3], [macd, .1], [relative, .15]].filter(([value]) => value !== null);
      const fromHistory = recent.length >= 3 && size > 0;
      const bias = fromHistory ? Math.max(-1, Math.min(1, (recent.at(-1).close - recent[0].close) / (size * 2)))
        : votes.length ? votes.reduce((sum, [value, weight]) => sum + value * weight, 0) / votes.reduce((sum, [, weight]) => sum + weight, 0) : null;
      if (reading || fromHistory) chartSignals.push({ tf, score: bias, fromHistory, trend: reading?.trend,
        momentum: reading?.momentum, macd: reading?.macd, macdSignal: reading?.macdSignal,
        bar: reading?.bar ? { high: reading.bar.high, low: reading.bar.low, status: reading.bar.status } : reading?.extremes,
        provisional: !fromHistory && !reading?.bar?.complete });
      if (bias === null) continue;
      const weight = weights[tf] || .05;
      weighted += bias * weight; weightSum += weight;
      trends.push(tf + " " + (bias > .15 ? "up" : bias < -.15 ? "down" : "range"));
    }
    const news = relevant(items, code, cutoff, session);
    const signals = headlineSignals(news, code);
    const bias = Math.max(-.18, Math.min(.18, .06 * signals.reduce((sum, item) =>
      sum + (item.direction === "up" ? 1 : item.direction === "down" ? -1 : 0), 0)));
    const manualTrend = ({ up: .5, down: -.5, sideways: 0 })[trend];
    const chartScore = manualTrend ?? (weightSum ? weighted / weightSum : 0);
    const eventRisk = news.some(item => item.inSession && item.impact === "high");
    return { news, bias, eventRisk, manualTrend, chartScore, score: chartScore + bias, weightSum, chartSignals, trends, indicators,
      headlineSignals: signals };
  }

  function forecast(input) {
    const { symbol: code, cutoff, session, digits, quote } = input;
    if (!symbol(code) || !session || cutoff >= session.start) throw Error("Choose an instrument and a session that opens after the analysis cutoff.");
    if (!price(quote?.value) || (quote.time !== null && (!Number.isFinite(quote.time) || quote.time > cutoff))) {
      throw Error("The forecast needs a valid screenshot price or a verified reference at or before the cutoff.");
    }
    const bars = input.bars || {};
    const readings = input.readings || [];
    const zone = session.zone;
    const check = ranges(bars, cutoff, zone, digits);
    if (check.issue) throw Error(check.issue + " Check your broker data and rollover.");
    const history = Object.fromEntries(Object.entries(bars).map(([tf, values]) => [tf, completed(values, tf, cutoff, zone)]));
    const daily = (history.D1 || []).slice(-14).map(bar => bar.high - bar.low).filter(n => n > 0);
    const useHistoricalRange = daily.length >= 3 && !input.overrideRange;
    const range = useHistoricalRange ? median(daily) : price(input.range) || median(daily);
    const tick = 10 ** -digits;
    if (!range || range < tick * 8 || range > quote.value / 2) {
      const error = Error("A price was detected, but the candle range was unreadable. Keep the high and low visible on the D1 chart or review the detected values below.");
      error.code = "CHART_RANGE_UNREADABLE";
      throw error;
    }
    const { news, bias, eventRisk, manualTrend, chartScore, score, weightSum, chartSignals, trends, indicators, headlineSignals } =
      analyzeEvidence({ readings, history, items: input.news || [], code, cutoff, session, trend: input.trend });
    const r = range * (eventRisk ? 1.12 : 1);
    const observed = quote.value;
    const nearby = [...(history.H1 || []).slice(-12), ...(history.H4 || []).slice(-12)];
    const primary = score > .21 ? "up" : score < -.21 ? "down" : "range";
    const selectLevel = (key, chartKey, lower) => {
      const usable = n => price(n) && (lower ? n < observed : n > observed) && Math.abs(n - observed) <= r * .42;
      const level = row => (row.bar || row.extremes)?.[key];
      const dailyReversal = primary === (lower ? "up" : "down") && readings.find(row => row.tf === "D1" && usable(level(row)));
      if (dailyReversal) return level(dailyReversal);
      const setup = [...nearby.map(bar => bar[key]), ...readings.filter(row => ["H4", "H1"].includes(row.tf))
        .flatMap(row => [row[chartKey], level(row)])].filter(usable);
      const candidates = setup.length ? setup : readings.flatMap(row => [row[chartKey], level(row)]).filter(usable);
      return lower ? Math.max(0, ...candidates) : Math.min(Infinity, ...candidates);
    };
    const support = price(input.support) || selectLevel("low", "support", true);
    const resistance = price(input.resistance) || selectLevel("high", "resistance", false);
    if (support >= observed || resistance <= observed) throw Error("Support must be below the reference price and resistance above it.");
    const round = n => Number(Math.max(tick, n).toFixed(digits));
    const open = round(observed);
    const lower = round(Math.min(open - tick, support ? support : open - r * .19));
    const upper = round(Math.max(open + tick, Number.isFinite(resistance) ? resistance : open + r * .19));
    function path(id, direction) {
      const close = direction === "up" ? Math.max(open + r * .4, upper + r * .07)
        : direction === "down" ? Math.min(open - r * .4, lower - r * .07) : Math.max(lower, Math.min(upper, open + score * r * .3));
      const low = direction === "up" ? open - r * .25 : direction === "down" ? Math.min(close - r * .21, open - r * .75) : Math.min(open - r * .5, lower - tick);
      const high = direction === "down" ? open + r * .25 : direction === "up" ? Math.max(close + r * .21, open + r * .75) : Math.max(open + r * .5, upper + tick);
      return { id, direction, lower, upper, candle: { open, high: round(high), low: round(low), close: round(close) } };
    }
    const paths = [path("primary", primary)];
    if (weightSum || support || Number.isFinite(resistance) || manualTrend !== undefined || bias || eventRisk) {
      const upsideDistance = upper - open, downsideDistance = open - lower;
      const breakout = Math.abs(score) >= .06 ? score > 0 ? "up" : "down" : upsideDistance <= downsideDistance ? "up" : "down";
      paths.push(path("alternate", primary === "up" ? "down" : primary === "down" ? "up" : breakout));
    }
    const notes = [...new Set(input.notes || [])];
    if (quote.time !== null && cutoff - quote.time > 2 * HOUR) notes.push("The reference price is more than two hours old at the cutoff.");
    if (session.start - cutoff > DAY) notes.push("The target opens more than 24 hours after the cutoff. A reopening gap can change the open.");
    const checked = Math.max(input.screenshotChecks || 0, check.count);
    if (!checked) notes.push("The D1 and intraday candles could not be matched by timestamp for a range check.");
    if (eventRisk) notes.push("A high-impact event widened the modeled range by 12%.");
    return { version: 1, symbol: code, ticker: input.ticker, cutoff, session, digits, quote, paths, range, trends, indicators, news, bias, eventRisk, notes,
      analysis: { chartSignals, chartScore, chartWeight: weightSum, score, headlineSignals, modeledRange: r,
        observedSupport: !!support, observedResistance: Number.isFinite(resistance) },
      clock: input.clock, rangeSource: useHistoricalRange ? "Median of " + daily.length + " completed D1 ranges"
        : input.rangeLabel || (price(input.range) ? "Reviewed daily range" : daily.length + " completed D1 ranges"), checked, source: input.source };
  }

  function trackPaths([primary, alternate], allowLaterBreakout = false) {
    const states = { primary: "waiting", alternate: "waiting" };
    let inside = 0, last = null;
    function update(path, zone, bar) {
      if (!path || states[path.id] === "invalidated") return;
      if (path.direction === "range") {
        if (zone !== "range") { states[path.id] = "invalidated"; return; }
        inside = last !== null && bar.end - last === HOUR ? inside + 1 : 1;
        last = bar.end;
        if (inside >= 2) states[path.id] = "active";
      } else if (zone === path.direction) states[path.id] = "active";
      // For a range setup, the first break can be on either side. The selected alternate can confirm later.
      else if (zone !== "range" && (path.id === "primary" || !allowLaterBreakout || primary.direction !== "range" ||
          states[path.id] === "active")) {
        states[path.id] = "invalidated";
      }
    }
    return {
      states,
      add(bar) {
        const zone = bar.close > primary.upper ? "up" : bar.close < primary.lower ? "down" : "range";
        update(primary, zone, bar);
        if (states.primary === "invalidated") update(alternate, zone, bar);
      }
    };
  }
  function evaluate(report, actual, closes) {
    const tracker = trackPaths(report.paths, !!report.analysis && !report.explanationFromCurrentCharts);
    const eligible = closes.filter(bar => Number.isFinite(bar.end) && bar.end >= report.session.start + HOUR
      && bar.end <= Math.min(actual?.time ?? Infinity, report.session.end) && price(bar.close)).sort((x, y) => x.end - y.end);
    for (const bar of eligible) tracker.add(bar);
    return Object.fromEntries(report.paths.map(path => {
      let state = tracker.states[path.id];
      const errors = actual ? Object.fromEntries(fields.map(key => [key, Number((actual[key] - path.candle[key]).toFixed(report.digits))])) : null;
      if (actual?.final) {
        if (state === "active") state = fields.every(key => errors[key] === 0) ? "matched" : "miss";
        if (state === "waiting") state = "unconfirmed";
      }
      return [path.id, { state, errors }];
    }));
  }
  function actualFromBars(report, bars, now, quote) {
    const { start, end, zone } = report.session;
    if (now < start) return null;
    const day = (bars.D1 || []).find(bar => bar.time === start && valid(bar));
    const lower = (bars.M15 || []).filter(bar => bar.time >= start && bar.time < end && bar.time <= now && valid(bar)).sort((a, b) => a.time - b.time);
    let candle;
    if (day && (now >= end && day.complete !== false || now < end && day.complete === false)) {
      candle = { ...day, final: now >= end, time: Math.min(now, end) };
    } else if (lower.length) {
      const last = lower.at(-1);
      const contiguous = lower.every((bar, i) => bar.time === start + i * HOUR / 4);
      const final = now >= end && contiguous && last.time + HOUR / 4 === end && lower.every(bar => bar.complete !== false);
      candle = { open: lower[0].open, high: Math.max(...lower.map(bar => bar.high)), low: Math.min(...lower.map(bar => bar.low)),
        close: last.close, time: Math.min(now, end, last.time + HOUR / 4), final, partial: !contiguous || now >= end && !final };
    }
    if (!candle) return null;
    if (!candle.final && price(quote?.value) && quote.time >= candle.time && quote.time < end && quote.time <= now) {
      candle.close = quote.value; candle.high = Math.max(candle.high, quote.value); candle.low = Math.min(candle.low, quote.value); candle.time = quote.time;
    }
    const closes = new Map(completed(bars.H1, "H1", Math.min(now, end), zone).filter(bar => bar.time >= start).map(bar => [bar.time + HOUR, bar.close]));
    const times = new Map(lower.map(bar => [bar.time, bar]));
    for (let hour = start; hour + HOUR <= Math.min(now, end); hour += HOUR) {
      const group = [0, 1, 2, 3].map(i => times.get(hour + i * HOUR / 4));
      if (!closes.has(hour + HOUR) && group.every(bar => bar && bar.complete !== false)) closes.set(hour + HOUR, group[3].close);
    }
    return { candle, closes: [...closes].map(([end, close]) => ({ end, close })) };
  }
  function backtest(series, setup, now = Date.now()) {
    const rows = completed(series, "D1", now, setup.zone);
    const totals = Object.fromEntries(fields.map(key => [key, [0, 0]]));
    let count = 0, covered = 0;
    for (let i = Math.max(6, rows.length - 90); i < rows.length; i++) {
      const actual = rows[i];
      const day = local(actual.time, setup.zone).slice(0, 10);
      const session = sessionFor(datePlus(day, setup.rollover === "00:00" ? 0 : 1), setup.zone, setup.rollover);
      if (!session || session.start !== actual.time) continue;
      const prior = rows.slice(Math.max(0, i - 24), i).filter(bar => endOf(bar, "D1", setup.zone) <= actual.time);
      if (prior.length < 5) continue;
      const last = prior.at(-1), cutoff = actual.time - 1;
      const range = median(prior.slice(-14).map(bar => bar.high - bar.low));
      const quote = { value: last.close, time: cutoff };
      if (!(range >= 8 * 10 ** -setup.digits && range < last.close / 2)) continue;
      const prediction = forecast({ ...setup, cutoff, session, quote, range, bars: { D1: prior } }).paths[0].candle;
      const baseline = { open: last.close, high: last.close + range / 2, low: last.close - range / 2, close: last.close };
      for (const key of fields) { totals[key][0] += Math.abs(prediction[key] - actual[key]); totals[key][1] += Math.abs(baseline[key] - actual[key]); }
      if (actual.high <= prediction.high && actual.low >= prediction.low) covered++;
      count++;
    }
    if (!count) throw Error("Import at least seven completed D1 bars with the selected broker rollover.");
    return { count, covered, errors: Object.fromEntries(fields.map(key => [key, totals[key].map(n => n / count)])) };
  }

  const api = { HOUR, DAY, frames, fields, symbol, display, decimals, price, valid, candleExtremes, frame, duration, time, local, nextSession, sessionFor,
    endOf, completed, csv, brokerCSV, calendar, ranges, readScreenshots, forecast, trackPaths, evaluate, actualFromBars, backtest,
    analyzeEvidence, relevant, marketTerms: code => (terms[code] || "").split("|").filter(term => /^[A-Za-z ]+$/.test(term)) };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ForexEngine = api;
})(globalThis);
