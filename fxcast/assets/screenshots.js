(() => {
  "use strict";

  const E = window.ForexEngine;
  const decimal = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?`;
  const numberPattern = new RegExp(decimal, "g");
  const labeledPricePattern = new RegExp("\\b(OPEN|HIGH|LOW|CLOSE|O|H|L|C)\\s*[:=]?\\s*(" +
    decimal + ")(?![0-9.,:])(?=\\s|[,;|%)]|[OHLC]|$)", "gi");
  const ohlcFields = { O: "open", H: "high", L: "low", C: "close" };
  const framePattern = /(?:^|[^a-z0-9])(M(?:[1-9]|[1-5]\d)|H(?:[1-9]|1\d|2[0-3])|D1|W1)(?=$|[^a-z0-9])/i;
  const tradingViewFrame = { "1": "M1", "3": "M3", "5": "M5", "15": "M15", "30": "M30", "45": "M45",
    "1h": "H1", "2h": "H2", "3h": "H3", "4h": "H4", "1d": "D1", D: "D1", "1w": "W1", W: "W1" };
  const clean = text => text.replace(/[−–—]/g, "-").replace(/\s*\.\s+(?=\d)/g, ".").trim();
  const blue = (r, g, b) => b - r > 37 && g - r > 11 && b - g > 18;
  const dark = (r, g, b, threshold) => Math.max(r, g, b) < threshold && Math.max(r, g, b) - Math.min(r, g, b) < 40;
  const light = (r, g, b) => Math.min(r, g, b) > 160 && Math.max(r, g, b) - Math.min(r, g, b) < 48;
  const padding = 9;
  const saturation = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);
  const bright = (r, g, b) => g - r > 42 && b - r > 30 && g > b + 3 && g < 224;
  const badged = (r, g, b) => saturation(r, g, b) > 65 && Math.max(r, g, b) > 100;

  function region(source, left, top, width, height, filter, scale = 1) {
    const x = Math.max(0, Math.round(left)), y = Math.max(0, Math.round(top));
    const w = Math.min(source.width - x, Math.round(width)), h = Math.min(source.height - y, Math.round(height));
    if (w <= 1 || h <= 1) return null;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale) + 2 * padding;
    canvas.height = Math.round(h * scale) + 2 * padding;
    const ctx = canvas.getContext("2d", { willReadFrequently: !!filter });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, x, y, w, h, padding, padding, w * scale, h * scale);
    if (filter) {
      const image = ctx.getImageData(padding, padding, Math.round(w * scale), Math.round(h * scale));
      for (let i = 0; i < image.data.length; i += 4) {
        const value = filter(image.data[i], image.data[i + 1], image.data[i + 2]) ? 0 : 255;
        image.data[i] = value;
        image.data[i + 1] = value;
        image.data[i + 2] = value;
      }
      ctx.putImageData(image, padding, padding);
    }
    return canvas;
  }

  function bands(from, to, predicate) {
    const rows = [];
    let start = -1;
    for (let row = from; row <= to; row++) {
      if (row < to && predicate(row)) {
        if (start < 0) start = row;
      } else if (start >= 0) {
        rows.push({ start, end: row, height: row - start });
        start = -1;
      }
    }
    return rows;
  }

  function locate(source) {
    const { width, height } = source;
    const data = source.getContext("2d").getImageData(0, 0, width, height).data;
    function count(y, from, to, step, predicate) {
      let total = 0;
      for (let x = from; x < to; x += step) {
        const i = (y * width + x) * 4;
        if (predicate(data[i], data[i + 1], data[i + 2])) total++;
      }
      return total;
    }
    const headerWidth = Math.floor(width * .164);
    const possibleHeaders = bands(0, Math.ceil(height * .29), y =>
      count(y, Math.round(width * .004), headerWidth, 1, blue) > width * .009);
    const title = possibleHeaders.find(row => row.height >= width * .011 && row.height <= width * .047 &&
      count(Math.floor((row.start + row.end) / 2), 0, headerWidth, 1, blue) > width * .027);
    if (title) {
      const ink = bands(0, Math.floor(width * .34), x => {
        for (let y = title.start; y < title.end; y++) {
          const i = (y * width + x) * 4;
          if (blue(data[i], data[i + 1], data[i + 2])) return true;
        }
        return false;
      });
      const arrow = ink.find((mark, index) => {
        if (!index || mark.start < title.height * 4 || mark.start - ink[index - 1].end < title.height * .26 ||
            mark.height > title.height * .75) return false;
        let first = title.end, last = title.start;
        for (let y = title.start; y < title.end; y++) {
          if (count(y, mark.start, mark.end, 1, blue)) { first = Math.min(first, y); last = y; }
        }
        return last - first > title.height * .24 && last - first < title.height * .66 &&
          first >= title.start + title.height * .14 && last <= title.end - title.height * .13;
      });
      title.symbolWidth = arrow?.start ?? width * .30;
    }
    const titleEnd = title?.end ?? height * .14;
    const gridRules = bands(Math.ceil(height * .37), Math.floor(height * .87), y => {
      const sampled = count(y, Math.ceil(width * .05), Math.ceil(width * .77), 5,
        (r, g, b) => saturation(r, g, b) < 12 && Math.max(r, g, b) > 173 && Math.max(r, g, b) < 249);
      return sampled > width * .105;
    }).filter(row => row.height >= Math.max(2, Math.floor(width * .003)));
    const panel = gridRules.find((row, index) => {
      const next = gridRules[index + 1];
      return next && next.start - row.start > height * .09 && next.start - row.start < height * .23;
    });
    const axisFrom = Math.floor(width * .826), axisTo = Math.floor(width * .953);
    const minBadge = Math.max(12, Math.floor(width * .016));
    const maxBadge = Math.floor(width * .088);
    function badges(predicate) {
      return bands(Math.min(height - 1, Math.ceil(titleEnd + width * .055)), Math.floor(panel?.start ?? height * .8),
        y => count(y, axisFrom, axisTo, 4, predicate) > (axisTo - axisFrom) * .13)
        .filter(row => row.height >= minBadge && row.height <= maxBadge).sort((a, b) => b.height - a.height);
    }
    const badge = badges(bright)[0] || badges(badged)[0];
    const corner = (Math.round(height * .25) * width + Math.round(width * .65)) * 4;
    const darkBackground = Math.max(data[corner], data[corner + 1], data[corner + 2]) < 95;
    return { title, panel, badge, data, darkBackground };
  }

  function instrument(text) {
    const chunks = clean(text).match(/[A-Za-z]{3}[\/_-]?[A-Za-z]{3}[A-Za-z0-9._-]*/g) || [];
    return chunks.find(chunk => E.symbol(chunk)) || "";
  }
  function chartTitle(text) {
    const ticker = instrument(text);
    const remainder = ticker ? text.slice(text.indexOf(ticker) + ticker.length) : text;
    const tf = remainder.match(framePattern)?.[1] || text.match(framePattern)?.[1];
    return { seenSymbol: ticker, seenFrame: E.frame(tf) };
  }

  function parseOHLC(text, quote, labeledOnly = false) {
    const line = clean(text);
    const labels = Object.fromEntries([...line.matchAll(labeledPricePattern)]
      .map(([, key, value]) => [ohlcFields[key[0].toUpperCase()], value.replace(/,/g, "")]));
    function checked(bar) {
      if (!E.candleExtremes(bar) || Number(bar.high) >= 1.5 * Number(bar.low)) return null;
      if (quote && (Number(quote) > 1.05 * Number(bar.high) || Number(quote) < .95 * Number(bar.low))) return null;
      return { ...bar, status: "unknown", start: "" };
    }
    const labeled = checked(labels);
    if (labeled || labeledOnly) return labeled;
    const numbers = line.match(numberPattern) || [];
    for (let i = 0; i <= numbers.length - 4; i++) {
      const [open, high, low, close] = numbers.slice(i, i + 4).map(n => n.replace(/,/g, ""));
      const digits = [open, high, low, close].map(value => value.split(".")[1]?.length || 0);
      if (Math.max(...digits) - Math.min(...digits) > 1) continue;
      const bar = checked({ open, high, low, close });
      if (bar) return bar;
    }
    return null;
  }

  function parseIndicators(text) {
    const line = clean(text);
    const mom = line.match(/momentum\s*\(\s*14\s*\)\s*(\d{2,3}(?:\.\d{1,5})?)/i);
    const macd = line.match(/macd\s*\(\s*\d{1,3}\s*[,;]\s*\d{1,3}\s*[,;]\s*\d{1,3}\s*\)\s*([-+]?\d+(?:\.\d+)?)?(?:\s+([-+]?\d+(?:\.\d+)?))?/i);
    return { momentum: mom ? Number(mom[1]) : null, macd: macd?.[1] ? Number(macd[1]) : null,
      macdSignal: macd?.[2] ? Number(macd[2]) : null };
  }

  function tickSize(values) {
    const counts = new Map();
    for (const item of values) {
      const precision = item.text.split(".")[1]?.length || 0;
      counts.set(precision, (counts.get(precision) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  }

  function priceScale(canvas, geometry) {
    const { width, height } = canvas;
    const end = Math.min(geometry.panel?.start ?? Math.floor(height * .84), height);
    const top = geometry.title?.start ?? Math.floor(height * .06);
    const left = Math.floor(width * .82);
    function marks(result, scale) {
      const rows = (result.blocks || []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines));
      return rows.flatMap(line => {
        const text = clean(line.words.map(word => word.text).join(" ")).replace(/,/g, "");
        if (!/^\d+(?:\.\d{1,8})?$/.test(text) || line.confidence < 48 || !E.price(text)) return [];
        const y = top + ((line.bbox.y0 + line.bbox.y1) / 2 - padding) / scale;
        return [{ y, text, value: Number(text) }];
      }).sort((a, b) => a.y - b.y);
    }
    return { top, end, left, marks };
  }

  function fitPriceScale(marks, quote, glyphHeight) {
    if (marks.length < 3) return null;
    const usable = marks.filter(mark => mark.value > quote * .50 && mark.value < quote * 1.50).slice(0, 45);
    const count = 3;
    let best = null;
    for (const [i, top] of usable.entries()) {
      for (const bottom of usable.slice(i + 1)) {
        if (bottom.y - top.y < Math.max(30, 1.5 * glyphHeight) || bottom.value >= top.value) continue;
        const slope = (bottom.value - top.value) / (bottom.y - top.y);
        const offset = top.value - slope * top.y;
        const tolerance = Math.abs(slope) * Math.max(2, .15 * glyphHeight);
        const match = usable.filter(mark => Math.abs(offset + slope * mark.y - mark.value) <= tolerance);
        if (match.length < count || (best && match.length <= best.match.length)) continue;
        best = { slope, offset, match };
      }
    }
    if (!best) return null;
    const [high, low] = [best.match[0], best.match.at(-1)];
    if (quote > high.value * 1.03 || quote < low.value * .97 || low.y - high.y < glyphHeight * 4) return null;
    return { ...best, digits: tickSize(best.match), top: high.y, end: low.y };
  }

  function candleColor(r, g, b) {
    if (g - r > 48 && g - b < 46 && b - r > 40 && g < 215) return 1;
    if (r - Math.max(g, b) > 58 && r > 179 && g > 57 && g < 126 && Math.abs(g - b) < 42) return -1;
    return 0;
  }

  function columnCandle(data, width, x, top, end) {
    let best = null, start = -1, last = -1, prior = 0;
    for (let y = top; y < end; y++) {
      const i = (y * width + x) * 4;
      const color = candleColor(data[i], data[i + 1], data[i + 2]);
      if (!color) continue;
      if (color === prior && y - last <= 2) last = y;
      else { start = last = y; prior = color; }
      if (!best || last - start > best.bottom - best.top) best = { top: start, bottom: last, color };
    }
    return best;
  }

  function recentCandleRange(canvas, geometry, scale, quote, panelEnd) {
    const { width, height } = canvas;
    const { badge, data, title } = geometry;
    if (!badge || !scale) return null;
    const glyph = title?.height || width * .022;
    const base = title ? Math.round(title.end + glyph * 3.6) : Math.round(height * .14);
    const top = Math.max(base, Math.round(scale.top - glyph * 2));
    const bottom = Math.min(panelEnd, Math.round(scale.end + glyph * 2));
    const right = Math.round(width * .81);
    const left = Math.round(width * .035);
    const badgeCenter = badge.start + (title?.height ? glyph * .67 : badge.height * .27);
    const at = y => scale.offset + scale.slope * y;
    if (Math.abs(at(badgeCenter) - quote) > Math.max(Math.abs(scale.slope) * glyph * 1.5, 2 * 10 ** -scale.digits)) return null;
    const minLength = Math.max(3, Math.floor(glyph * .12));
    const maxWidth = Math.max(7, Math.floor(glyph * 2.6));
    const shapes = [];
    for (let x = left; x < right; x++) {
      const best = columnCandle(data, width, x, top, bottom);
      if (!best || best.bottom - best.top < minLength) continue;
      const prev = shapes.at(-1);
      if (prev && x - prev.last <= 1 && best.color === prev.color &&
          Math.min(prev.bottom, best.bottom) - Math.max(prev.top, best.top) >= minLength) {
        prev.last = x;
        prev.top = Math.min(prev.top, best.top);
        prev.bottom = Math.max(prev.bottom, best.bottom);
      } else shapes.push({ first: x, last: x, ...best });
    }
    const last = shapes.at(-1);
    if (!last || last.last - last.first < 1 || last.last - last.first > maxWidth ||
        badgeCenter < last.top - glyph || badgeCenter > last.bottom + glyph) return null;
    const preceding = shapes.slice(0, -1).filter(shape => shape.last - shape.first <= maxWidth).at(-1);
    if (!preceding || last.first - preceding.first > glyph * 5) return null;
    const high = at(last.top), low = at(last.bottom);
    if (!(high >= quote && low <= quote && high > low && low > quote * .5 && high < quote * 1.5)) return null;
    const digits = Math.min(8, Math.max(scale.digits, String(quote).split(".")[1]?.length || 0));
    const unit = 10 ** -digits;
    const highText = high.toFixed(digits), lowText = low.toFixed(digits);
    if (high - low < 8 * unit) return null;
    return { high: highText, low: lowText, source: "price-scale" };
  }

  function candleTrend(canvas, geometry) {
    const { width, height } = canvas;
    const { title, panel, badge, data } = geometry;
    if (!title || !badge) return "unclear";
    const end = panel?.start ?? Math.floor(height * .8);
    const top = Math.min(end - 1, Math.round(title.end + title.height * 3.5));
    const right = Math.floor(width * .81), left = Math.floor(width * .013);
    const candles = [];
    for (let x = left; x < right; x++) {
      const best = columnCandle(data, width, x, top, end);
      if (!best || best.bottom - best.top < Math.max(4, width * .008)) continue;
      const prev = candles.at(-1);
      if (prev && x - prev.last < Math.max(2, width * .0035) && best.color === prev.color &&
          Math.abs(best.top - prev.top) + Math.abs(best.bottom - prev.bottom) < width * .045) {
        prev.last = x;
        if (best.bottom - best.top > prev.bottom - prev.top) Object.assign(prev, best);
      } else candles.push({ first: x, last: x, ...best });
    }
    const bodies = candles.filter(row => row.last - row.first >= width * .002).slice(-14);
    if (bodies.length < 5) return "unclear";
    const midpoint = body => (body.top + body.bottom) / 2;
    const shift = (bodies.slice(0, 2).reduce((sum, bar) => sum + midpoint(bar), 0)
      - bodies.slice(-2).reduce((sum, bar) => sum + midpoint(bar), 0)) / 2;
    const size = bodies.map(bar => bar.bottom - bar.top).sort((a, b) => a - b)[Math.floor(bodies.length / 2)];
    const threshold = Math.max(height * .018, size * .75);
    return shift > threshold ? "up" : shift < -threshold ? "down" : "sideways";
  }

  async function open() {
    if (!window.Worker || !window.WebAssembly) throw Error("This browser could not start the screenshot reader. Open the page in Chrome, Edge, Firefox or Safari.");
    if (!window.Tesseract || !window.ForexOCRData) throw Error("Screenshot reader files did not load. Check the assets/ocr folder and reload the page.");
    const { english, worker: script } = window.ForexOCRData;
    const workerURL = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
    let worker;
    let fail;
    const failed = new Promise((_, reject) => { fail = reject; });
    const result = (promise, ms) => {
      let timer;
      return Promise.race([promise, failed, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("The screenshot reader timed out. Try a clearer or smaller image.")), ms);
      })]).finally(() => clearTimeout(timer));
    };
    try {
      const data = Uint8Array.from(atob(english), char => char.charCodeAt(0));
      worker = await result(window.Tesseract.createWorker([{ code: "eng", data }], 1, {
        workerPath: workerURL, workerBlobURL: false, cacheMethod: "none",
        errorHandler: error => fail(Error("Screenshot reader error. " + String(error).slice(0, 160)))
      }), 20_000);
    } finally { URL.revokeObjectURL(workerURL); }
    async function recognize(canvas, psm = 7, characters = "", blocks = false) {
      if (!canvas) return blocks ? {} : "";
      const response = await result(worker.recognize(canvas, { tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: characters },
        { text: true, blocks }), 14_000);
      return blocks ? response.data : clean(response.data.text);
    }

    async function read(canvas) {
      const { width, height } = canvas;
      const geometry = locate(canvas);
      const { title, panel, badge, darkBackground } = geometry;
      const glyph = title?.height || width * .022;
      const foreground = threshold => darkBackground ? light : (r, g, b) => dark(r, g, b, threshold);
      let identity = { seenSymbol: "", seenFrame: "" };
      let bar = null, visiblePrice = "", badgeText = "";
      if (badge) {
        const label = region(canvas, width * .821, badge.start, width * .153, Math.min(badge.height, glyph * 1.66), light);
        badgeText = await recognize(label, 7, "0123456789., ");
        const candidate = badgeText.match(/^(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{1,8}(?=\s|$)/)?.[0];
        if (candidate) visiblePrice = candidate.replace(/,/g, "");
      }
      if (title) {
        const headerTextColor = foreground(145);
        const header = region(canvas, 0, title.start - glyph * .26, width * .39, glyph * 1.53,
          (r, g, b) => blue(r, g, b) || headerTextColor(r, g, b), Math.max(1, 29 / glyph));
        const headerText = await recognize(header);
        identity = chartTitle(headerText.replace(/(?<=[a-z0-9])([▼▾+»])(?=[a-z0-9])/gi, " "));
        const symbolLabel = region(canvas, 0, title.start - glyph * .25, title.symbolWidth, glyph * 1.48,
          blue, Math.max(1, 28 / glyph));
        identity.seenSymbol = instrument(await recognize(symbolLabel)) || identity.seenSymbol;
        if (!identity.seenFrame) {
          const controls = region(canvas, width * .60, title.start - width * .137, width * .13, width * .072, null, 1.5);
          identity.seenFrame = chartTitle(await recognize(controls)).seenFrame;
        }
        const top = title.start + glyph * 2.9;
        for (const threshold of darkBackground ? [145] : [107, 145, 180]) {
          const priceRow = region(canvas, width * .004, top, width * .72, glyph * 1.86,
            foreground(threshold), Math.max(1.25, 45 / glyph));
          bar = parseOHLC(await recognize(priceRow), visiblePrice);
          if (bar) break;
        }
        if (!bar) {
          for (const offset of [2.2, 3.5, 4.2]) {
            const priceRow = region(canvas, width * .004, title.start + glyph * offset, width * .77, glyph * 2.1,
              foreground(155), Math.max(1.2, 30 / glyph));
            const raw = await recognize(priceRow, 6);
            bar = raw.split("\n").map(line => parseOHLC(line, visiblePrice)).find(Boolean) || null;
            if (bar) break;
          }
        }
      }
      if (!identity.seenSymbol || !identity.seenFrame || !bar) {
        const header = region(canvas, 0, 0, width * .87, Math.min(height * .27, width * .50), null,
          Math.min(1.6, 1100 / width));
        const text = await recognize(header, 11);
        const fallback = chartTitle(text);
        identity.seenSymbol ||= fallback.seenSymbol;
        identity.seenFrame ||= fallback.seenFrame;
        if (!identity.seenFrame) {
          const tv = text.match(/[·|]\s*(1h|2h|3h|4h|1D|1W|D|W|45|30|15|5|3|1)(?=\s*(?:[·|]|\n|$))/i)?.[1];
          identity.seenFrame = tradingViewFrame[tv?.toLowerCase()] || tradingViewFrame[tv?.toUpperCase()] || "";
        }
        bar ||= text.split("\n").map(line => parseOHLC(line, visiblePrice, true)).find(Boolean) || null;
      }
      if (bar?.close && badge) {
        const printed = bar.close.replace(".", "");
        if (badgeText.replace(/\D/g, "") === printed) visiblePrice = bar.close;
        if (visiblePrice && Math.abs(Number(visiblePrice) - Number(bar.close)) > Number(bar.close) * .002) visiblePrice = "";
      }
      if (bar?.close && badge && bar.close === visiblePrice) {
        const timer = region(canvas, width * .821, badge.start + glyph * 1.48, width * .145, Math.max(0, badge.height - glyph * 1.55), light, 1.25);
        if (/\d+:\d{2}|\d+\s*[dh]\s*\d*/i.test(await recognize(timer, 7, "0123456789:dh "))) bar.status = "forming";
      }
      if (bar?.close && !visiblePrice) visiblePrice = bar.close;

      const indicators = region(canvas, 0, panel ? panel.end : height * .642, width * .816, glyph * 1.87,
        foreground(190), Math.max(1, 27 / glyph));
      const momentum = parseIndicators(await recognize(indicators));
      const notes = [];
      if (!bar && E.price(visiblePrice)) {
        const axis = priceScale(canvas, geometry), zoom = Math.max(1, 30 / glyph);
        const area = region(canvas, axis.left, axis.top, width - axis.left, axis.end - axis.top,
          foreground(155), zoom);
        const prices = await recognize(area, 11, "0123456789., ", true);
        const scale = fitPriceScale(axis.marks(prices, zoom), Number(visiblePrice), glyph);
        bar = recentCandleRange(canvas, geometry, scale, Number(visiblePrice), axis.end);
      }
      if (!identity.seenSymbol || !identity.seenFrame) notes.push("The chart header was only partly readable.");
      if (!bar) notes.push("The displayed OHLC could not be verified.");
      else if (bar.source === "price-scale") notes.push("Estimated the latest candle's high and low from the visible price scale.");
      else if (!E.valid(bar)) notes.push("Read the labeled high and low. Full OHLC was incomplete.");
      if (!visiblePrice) notes.push("The visible price was unreadable.");
      const structure = candleTrend(canvas, geometry);
      let trend = structure;
      if (structure === "unclear" && E.valid(bar)) {
        const movement = (Number(bar.close) - Number(bar.open)) / (Number(bar.high) - Number(bar.low));
        trend = movement > .25 ? "up" : movement < -.25 ? "down" : "sideways";
        notes.push("Trend uses the displayed candle body.");
      }
      return { ...identity, ...momentum, bar, visiblePrice, trend, note: notes.join(" ") };
    }
    return { read, close: () => { void worker.terminate(); } };
  }

  window.ForexScreenshots = Object.freeze({ open });
})();
