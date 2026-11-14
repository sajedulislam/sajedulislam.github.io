(() => {
  "use strict";

  const E = window.ForexEngine;
  const analysis = window.ForexAnalysis;
  const sources = window.ForexWeb;
  const defaults = { zone: "Etc/UTC", rollover: "00:00" };
  const $ = id => document.getElementById(id);
  const val = id => $(id).value.trim();
  const put = (id, value) => { $(id).value = value ?? ""; };
  const fixed = (n, digits) => Number(n).toFixed(digits);
  const recordKey = "fx-market-analyst-v1-records";
  const state = {
    slots: [], nextSlot: 0, cropSlot: null, review: [], detected: null, clock: null,
    feeds: null, manualNews: [],
    report: null, mode: "", actual: null, closes: [], busy: false, loadingImage: false,
    aiReport: null, aiPending: null, plot: []
  };
  const palette = { primary: "#8bbcff", alternate: "#ffd091", observed: "#7ee8c4" };
  if (!E || !analysis || !sources || !window.ForexScreenshots || !window.Tesseract || !window.ForexOCRData) {
    message("analysis-status", "App files did not load. Publish index.html with the complete assets folder and reload the page.", "error");
    return;
  }

  function el(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function button(label, className, handler) {
    const node = el("button", className, label);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }
  function message(id, text = "", mood = "") {
    const node = $(id);
    node.textContent = text;
    node.className = "message" + (mood ? " " + mood : "");
    node.hidden = !text;
  }
  function readStorage(key, otherwise) {
    try { return JSON.parse(localStorage.getItem(key)) ?? otherwise; } catch { return otherwise; }
  }
  function writeStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
  function dateTime(ms, zone) {
    return new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "short", day: "numeric",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
  }
  function safeLink(text) {
    try {
      const url = new URL(text);
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch { return ""; }
  }

  function sessionSettings() {
    const zone = val("zone") || defaults.zone;
    const rollover = val("rollover") || defaults.rollover;
    try { new Intl.DateTimeFormat("en", { timeZone: zone }); } catch { throw Error("Enter an IANA broker time zone, such as America/New_York."); }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(rollover)) throw Error("Enter a valid daily rollover time.");
    return { zone, rollover };
  }
  function setup(chart = state.detected, now = state.clock && clockNow(state.clock)) {
    const { zone, rollover } = sessionSettings();
    const symbol = chart?.symbol || state.report?.symbol;
    if (!symbol) throw Error("Analyze screenshots first to detect the instrument.");
    now ??= state.report?.lockedAt ?? state.report?.cutoff;
    if (!Number.isFinite(now)) throw Error("Internet time has not been loaded yet.");
    const cutoff = now;
    const digits = chart?.digits ?? state.report?.digits ?? E.decimals(symbol);
    const session = E.nextSession(cutoff, zone, rollover);
    return { symbol, ticker: chart?.ticker || state.report?.ticker, zone, rollover, digits, cutoff, session };
  }
  const profile = data => [data.symbol, (data.ticker || data.symbol).toUpperCase().replace(/[\/_-]/g, ""),
    data.zone ?? data.session.zone, data.rollover ?? data.session.rollover].join("|");
  function showSetup() {
    if (!state.report) {
      $("pair-chip").hidden = !state.detected;
      $("pair-chip").textContent = state.detected?.ticker || "";
    }
    if (!state.detected) {
      $("session-preview").hidden = true;
      return;
    }
    $("session-preview").hidden = false;
    try { const data = setup(); $("session-preview").textContent = state.detected.ticker + " · Next day " + data.session.date; }
    catch (error) { $("session-preview").textContent = error.message; }
  }

  async function readClock() {
    state.clock = await sources.clock();
    return state.clock;
  }
  const clockNow = clock => clock.now + Math.round(performance.now() - clock.measured);
  function newSlot(tf = "") {
    return { id: "chart-" + (++state.nextSlot), tf, image: null };
  }
  const filledSlots = () => state.slots.filter(slot => slot.image);
  function refreshAnalyze() {
    $("analyze").disabled = state.busy || state.loadingImage || !state.report && !filledSlots().length;
    $("extra-files").disabled = state.busy || state.loadingImage || state.slots.length >= 12;
  }
  function clearReport() {
    state.report = null; state.actual = null; state.closes = []; state.mode = "";
    state.aiReport = null; state.aiPending = null;
    render();
  }
  function invalidateReadings() {
    state.detected = null;
    state.review = [];
    if (state.report) clearReport();
    message("analysis-status");
    message("chart-status");
    renderReviews();
    showSetup();
  }
  function renderSlots() {
    const container = $("uploads"), extras = $("extra-uploads");
    container.replaceChildren();
    extras.replaceChildren();
    for (const slot of state.slots) {
      const row = state.review.find(item => item.id === slot.id);
      const frame = E.frame(row?.values?.seenFrame || row?.seenFrame);
      const name = slot.tf || frame || slot.name;
      const card = el("div", "slot" + (slot.image ? " ready" : ""));
      if (slot.tf) {
        const input = el("input", "sr");
        input.id = slot.id;
        input.type = "file";
        input.accept = "image/*";
        input.disabled = state.busy || state.loadingImage;
        input.setAttribute("aria-label", slot.tf + " screenshot");
        input.addEventListener("change", event => {
          const file = event.target.files[0];
          if (file) void chooseImages([file], slot);
        });
        const picker = el("label", "slot-picker");
        picker.htmlFor = input.id;
        const hint = frame && frame !== slot.tf ? "Detected " + frame : slot.image ? "Replace" : "Add screenshot";
        picker.append(el("strong", "", name), el("small", "", hint));
        card.append(input, picker);
      } else {
        const caption = el("p", "slot-caption", name);
        caption.title = slot.name;
        card.append(caption);
      }
      if (slot.image) {
        const preview = el("img");
        preview.src = slot.image.src;
        preview.alt = name + " chart preview";
        const actions = el("div", "slot-tools");
        actions.append(button("Crop", "", () => {
          state.cropSlot = slot; $("crop-image").src = slot.image.src;
          for (const [side, value] of Object.entries(slot.trim)) put("trim-" + side, value);
          cropPreview(); $("crop-dialog").showModal();
        }), button("Remove", "", () => {
          URL.revokeObjectURL(slot.image.src);
          slot.image = null;
          if (!slot.tf) state.slots = state.slots.filter(other => other !== slot);
          invalidateReadings();
          renderSlots();
        }));
        for (const control of actions.children) control.disabled = state.busy || state.loadingImage;
        card.append(preview, actions);
      }
      (slot.tf ? container : extras).append(card);
    }
    $("upload-count").textContent = filledSlots().length + " added";
    extras.hidden = !extras.childElementCount;
    refreshAnalyze();
  }
  async function chooseImages(files, target) {
    if (state.loadingImage || state.busy || !files.length) return;
    state.loadingImage = true;
    renderSlots();
    const room = target ? 1 : 12 - state.slots.length;
    const rejected = [];
    try {
      let changed = false;
      for (const file of files.slice(0, room)) {
        if (file.size > 20_000_000) { rejected.push("Images must be under 20 MB."); continue; }
        const image = new Image();
        image.src = URL.createObjectURL(file);
        try { await image.decode(); }
        catch { URL.revokeObjectURL(image.src); rejected.push("An image could not be opened. Use PNG, JPEG or WebP."); continue; }
        const slot = target || newSlot();
        if (slot.image) URL.revokeObjectURL(slot.image.src);
        Object.assign(slot, { name: file.name, image, trim: { top: 0, bottom: 0, left: 0, right: 0 } });
        if (!target) state.slots.push(slot);
        changed = true;
      }
      if (changed) invalidateReadings();
      if (files.length > room) rejected.push("You can add up to seven extra screenshots.");
      message(target ? "chart-status" : "extra-chart-status", [...new Set(rejected)].join(" "), rejected.length ? "error" : "");
    } finally { state.loadingImage = false; renderSlots(); }
  }
  const sides = ["top", "right", "bottom", "left"];
  const trimValues = () => Object.fromEntries(sides.map(side => [side, Number(val("trim-" + side))]));
  function cropPreview() {
    const trim = trimValues();
    $("crop-image").style.clipPath = "inset(" + sides.map(side => trim[side] + "%").join(" ") + ")";
  }
  function croppedChart(slot) {
    const image = slot.image, trim = slot.trim;
    const w = image.naturalWidth * (100 - trim.left - trim.right) / 100;
    const h = image.naturalHeight * (100 - trim.top - trim.bottom) / 100;
    if (w < 110 || h < 85) throw Error(slot.name + " crop is too small to read.");
    const canvas = el("canvas");
    const scale = Math.min(1, 2048 / Math.max(w, h));
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    context.drawImage(image, image.naturalWidth * trim.left / 100, image.naturalHeight * trim.top / 100,
      w, h, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function reviewField(parent, label, type, value, wide = false) {
    const holder = el("label", "field" + (wide ? " wide" : ""), label);
    const input = el("input");
    input.type = type === "decimal" ? "text" : type;
    if (type === "decimal") input.inputMode = "decimal";
    if (type === "datetime-local") input.step = "1";
    input.value = value ?? "";
    holder.append(input); parent.append(holder);
    return input;
  }
  function renderReviews() {
    $("review-panel").hidden = !state.review.length;
    const box = $("reviews");
    box.replaceChildren();
    for (const row of state.review) {
      const card = el("div", "reading");
      card.append(el("strong", "", (row.seenFrame || row.slot.tf || row.slot.name) + " screenshot"));
      if (row.note || row.visibleTime) card.append(el("p", "hint", [row.note, row.visibleTime && "Visible time " + row.visibleTime].filter(Boolean).join(" ")));
      const form = el("div", "fields");
      const values = row.values || row;
      row.fields = {};
      for (const [key, label, type] of [["seenSymbol", "Chart symbol", "text"], ["seenFrame", "Chart timeframe", "text"],
        ["visiblePrice", "Visible price", "decimal"], ["dailyRange", "Estimated D1 range", "decimal"],
        ["support", "Support", "decimal"], ["resistance", "Resistance", "decimal"],
        ["momentum", "Momentum (14)", "decimal"], ["macd", "MACD main", "decimal"],
        ["macdSignal", "MACD signal", "decimal"]]) {
        row.fields[key] = reviewField(form, label, type, values[key]);
      }
      const trend = el("label", "field wide", "Trend"), select = el("select");
      for (const t of ["unclear", "up", "down", "sideways"]) { const option = el("option", "", t); option.value = t; select.append(option); }
      select.value = values.trend || "unclear";
      trend.append(select); form.append(trend); row.fields.trend = select;
      row.fields.observed = reviewField(form, "Observation time in broker time or ISO UTC", "text",
        values.observed ?? row.visibleTime, true);
      card.append(form);
      const details = el("details", "inner"), group = el("div", "fields");
      details.open = $("review-panel").open && !E.candleExtremes(row.bar) && !E.valid(row.bar);
      details.append(el("summary", "", "Displayed candle and status"));
      row.fields.start = reviewField(group, "Bar start in broker time", "text", values.start ?? row.bar?.start, true);
      for (const key of E.fields) row.fields[key] = reviewField(group, key[0].toUpperCase() + key.slice(1), "decimal", values[key] ?? row.bar?.[key]);
      const status = el("label", "field wide", "Candle status"), statusSelect = el("select");
      for (const value of ["unknown", "forming", "closed"]) {
        const option = el("option", "", value);
        option.value = value;
        statusSelect.append(option);
      }
      statusSelect.value = values.status ?? row.bar?.status ?? "unknown";
      status.append(statusSelect); group.append(status); row.fields.status = statusSelect;
      details.append(group); card.append(details);
      box.append(card);
    }
  }
  async function readCharts() {
    if (state.review.length) return;
    message("chart-status", "Preparing screenshot reader…");
    const selected = filledSlots();
    const reader = await window.ForexScreenshots.open();
    const pending = [];
    try {
      for (const [index, slot] of selected.entries()) {
        message("chart-status", "Reading screenshot " + (index + 1) + " of " + selected.length + "…");
        let result;
        try { result = await reader.read(croppedChart(slot)); }
        catch (error) { result = { note: "Could not read " + slot.name + ". " + error.message }; }
        pending.push({ ...result, id: slot.id, slot });
      }
    } finally { reader.close(); }
    state.review = pending;
    renderReviews();
  }
  function chartReadings(now) {
    const { zone } = sessionSettings();
    const readings = state.review.map(row => {
      if (!row.values) return row;
      const values = Object.fromEntries(E.fields.map(key => [key, row.values[key]]));
      const changed = ["high", "low"].some(key => values[key] !== (row.bar?.[key] ?? ""));
      return { ...row, ...row.values, visibleTime: "", bar: {
        start: row.values.start, status: row.values.status, ...values, source: changed ? undefined : row.bar?.source
      } };
    });
    return E.readScreenshots(readings, { zone, cutoff: now });
  }
  function acceptCharts() {
    try {
      for (const row of state.review) row.values = Object.fromEntries(Object.entries(row.fields).map(([key, input]) => [key, input.value.trim()]));
      state.detected = chartReadings(state.clock ? clockNow(state.clock) : Infinity);
      showSetup(); renderSlots();
      if (state.report) clearReport();
      message("analysis-status");
      message("chart-status", state.detected.readings.length + " chart readings ready. Select Show analysis to use them.", "good");
    } catch (error) { message("chart-status", error.message, "error"); }
  }

  const customURLs = () => val("extra-news").split(/\n/).map(s => s.trim()).filter(Boolean).slice(0, 4);
  async function refreshNews(urls) {
    const reply = await sources.news(urls);
    state.feeds = { ...reply, checkedAt: performance.now(), urls: urls.join("\n") };
    const errors = reply.sources.filter(source => !source.ok);
    message("news-status", errors.map(source => source.name + ". " + source.message).join(" "));
    return state.feeds;
  }
  function renderManualNews() {
    $("manual-news").replaceChildren(...state.manualNews.filter(item => !item.imported).map(item => {
      const row = el("div", "manual-item");
      row.append(el("span", "", item.title), button("Remove", "btn quiet", () => {
        state.manualNews = state.manualNews.filter(other => other !== item); renderManualNews();
      }));
      return row;
    }));
  }
  function addNews() {
    try {
      const { zone } = sessionSettings();
      const title = val("news-title"), at = E.time(val("news-time"), zone), url = val("news-link");
      const type = val("news-kind");
      if (!title || !Number.isFinite(at)) throw Error("Enter the headline or event and its date and time.");
      if (url && !safeLink(url)) throw Error("Enter a valid source URL.");
      if (state.manualNews.filter(item => !item.imported).length >= 25) throw Error("Remove an older item before adding more news.");
      state.manualNews.push({ title, at, url, source: "Your input", instrument: state.detected?.symbol, manual: true,
        kind: type === "headline" ? "headline" : "event", impact: type, bias: val("news-bias") });
      put("news-title", ""); put("news-link", "");
      renderManualNews(); message("news-status", "News added to this analysis.", "good");
    } catch (error) { message("news-status", error.message, "error"); }
  }
  async function importCalendar(file) {
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw Error("Choose a calendar file under 2 MB.");
      const raw = (await file.text()).replace(/^\uFEFF/, "").trim();
      const events = E.calendar(raw.startsWith("[") ? JSON.parse(raw) : E.csv(raw));
      if (!events.length) throw Error("No timestamped events found. Use the JSON export or a CSV with timezone offsets.");
      state.manualNews = [...state.manualNews.filter(item => !item.imported), ...events.slice(0, 300).map(item => ({ ...item, imported: true }))];
      message("news-status", "Calendar imported. Relevant releases will appear in the forecast.", "good");
    } catch (error) { message("news-status", error.message, "error"); }
  }

  function marketInputs(data, chart, context) {
    const notes = [...chart.notes];
    for (const row of state.review) {
      if (row.note && !row.values && chart.readings.some(item => item.id === row.id)) notes.push((row.seenFrame || "Chart") + ". " + row.note);
    }
    for (const source of context.sources) if (!source.ok) notes.push(source.name + ". " + source.message);
    const calendar = context.sources.find(source => source.name === "Forex Factory" && source.ok);
    if (calendar && (!calendar.latest || calendar.latest < data.session.start)) {
      notes.push("The Forex Factory weekly export has no events as late as the target session.");
    }
    const bars = {};
    for (const row of chart.readings) {
      if (row.bar?.complete && !bars[row.tf]?.some(bar => bar.time === row.bar.time)) (bars[row.tf] ||= []).push(row.bar);
    }
    return { bars, readings: chart.readings, quote: chart.quote, range: chart.range, rangeLabel: chart.rangeLabel,
      notes, screenshotChecks: chart.checked, source: "screenshots", news: [...context.items, ...state.manualNews] };
  }
  const saved = () => {
    const rows = readStorage(recordKey, []);
    return Array.isArray(rows) ? rows.filter(row => row?.report?.version === 1 && row.report.session
      && row.report.paths?.length && row.report.paths.every(path => E.valid(path.candle))) : [];
  };
  const identity = report => profile(report) + "|" + report.session.start + "|" + report.session.end;
  function save() {
    if (state.mode !== "locked") return true;
    const key = identity(state.report);
    return writeStorage(recordKey, [{ report: state.report, actual: state.actual, closes: state.closes },
      ...saved().filter(row => identity(row.report) !== key)].slice(0, 12));
  }
  function restore(row) {
    const report = row.report;
    state.report = { ...report, brief: report.brief || analysis.summarize(report) };
    state.actual = row.actual || null;
    state.closes = row.closes || []; state.mode = "locked";
  }
  function reviewEvidenceWithAI(report) {
    if (!report.brief || state.aiReport === report) return;
    const provider = window.LanguageModel;
    if (!provider) return;
    state.aiReport = report;
    state.aiPending = report;
    renderAssessment(report);
    void analysis.reviewWithAI(report, report.brief, provider).then(selection => {
      if (state.report !== report) return;
      state.aiPending = null;
      if (selection) {
        state.report.aiEvidence = selection;
        save();
      }
      renderPaths(report);
      renderAssessment(report);
    });
  }
  async function generate() {
    if (state.busy || state.loadingImage) return;
    if (state.report) { showResults(); return; }
    if (!filledSlots().length) return;
    state.busy = true;
    renderSlots();
    message("analysis-status", "Reading your charts and checking online sources…");
    try {
      const urls = customURLs();
      const feedRequest = !state.feeds || performance.now() - state.feeds.checkedAt > 600_000 || state.feeds.urls !== urls.join("\n")
        ? refreshNews(urls) : Promise.resolve(state.feeds);
      const [clock, charts, news] = await Promise.allSettled([readClock(), readCharts(), feedRequest]);
      if (charts.status === "rejected") throw charts.reason;
      if (clock.status === "rejected") throw clock.reason;
      const cutoff = clockNow(clock.value);
      state.detected = chartReadings(cutoff);
      showSetup();
      const data = setup(state.detected, cutoff);
      const already = saved().find(row => row.report.clock && identity(row.report) === identity(data));
      if (already) {
        restore(already);
        if (!state.report.brief) {
          const locked = state.report;
          const { chartSignals, chartScore, weightSum, headlineSignals } = E.analyzeEvidence({
            code: locked.symbol, cutoff: locked.cutoff, session: locked.session,
            readings: state.detected.readings, history: {}, items: locked.news || []
          });
          const extended = { ...locked, analysis: { chartSignals, chartScore, chartWeight: weightSum, headlineSignals },
            explanationFromCurrentCharts: true };
          state.report = { ...extended, brief: analysis.summarize(extended) };
        }
      } else {
        message("analysis-status", "Checking market headlines and economic data…");
        const feeds = news.status === "fulfilled" ? news.value : { items: [], sources: [
          { name: "Automatic news", ok: false, message: "News feeds unavailable." }
        ] };
        const context = await sources.context(data, feeds);
        const generated = E.forecast({ ...data, ...marketInputs(data, state.detected, context), clock: state.clock.source });
        const report = { ...generated, lockedAt: cutoff, sourceChecks: context.sources,
          official: context.official.filter(item => item.ok).map(item => item.fact),
          officialChecks: context.official.map(({ name, ok }) => ({ name, ok })) };
        state.report = { ...report, brief: analysis.summarize(report) };
        state.mode = "locked";
        state.actual = null;
        state.closes = [];
      }
      message("chart-status", state.detected.readings.length + " chart readings used.", "good");
      const persisted = save();
      const outcome = already ? "Opened the forecast already locked for this session."
        : persisted ? "Forecast locked for this session." : "Forecast locked for this tab.";
      message("analysis-status", outcome, "good");
      render();
      showResults();
      reviewEvidenceWithAI(state.report);
    } catch (error) {
      message("analysis-status", error.message, "error");
      message("chart-status");
      if (state.review.length && (error.code === "CHART_RANGE_UNREADABLE" ||
          /^(?:The symbol was unreadable|A reference price was unreadable)/.test(error.message || ""))) {
        $("review-panel").open = true;
        renderReviews();
      }
    }
    finally { state.busy = false; renderSlots(); }
  }

  const directions = { up: "Upside continuation", down: "Downside expansion", range: "Range holds" };
  const statuses = { waiting: "Waiting", active: "Confirmed", invalidated: "Invalidated", matched: "Exact at selected precision",
    miss: "Confirmed · price miss", unconfirmed: "Unconfirmed" };
  function metrics(candle, digits, errors, final) {
    const list = el("dl", "metrics");
    for (const key of E.fields) {
      const cell = el("div"), value = el("dd", "", fixed(candle[key], digits));
      if (errors) value.append(el("small", "", (final ? "Δ " : "Now Δ ") + (errors[key] > 0 ? "+" : "") + fixed(errors[key], digits)));
      cell.append(el("dt", "", key[0].toUpperCase() + key.slice(1)), value);
      list.append(cell);
    }
    return list;
  }
  function describe(path, digits, rangeAlternate) {
    const low = fixed(path.lower, digits), high = fixed(path.upper, digits);
    const trigger = path.direction === "up" ? "H1 closes above " + high + "."
      : path.direction === "down" ? "H1 closes below " + low + "." : "Two consecutive H1 closes within " + low + " to " + high + ".";
    const invalidation = path.direction === "up" ? "H1 closes below " + low + "."
      : path.direction === "down" ? "H1 closes above " + high + "." : "H1 closes outside the range.";
    const theory = path.direction === "range" ? "The close stays between the hourly boundaries. The candle can still wick outside them."
      : path.direction === "up" ? "A sustained break above resistance favors a close above the reference price."
      : "A sustained break below support favors a close below the reference price.";
    return { trigger: path.id === "alternate" ? "After the primary invalidates, " + trigger : trigger,
      invalidation: rangeAlternate ? invalidation.replace("H1 closes", "After activation, H1 closes") : invalidation, theory };
  }
  function describeLine(target, label, body) {
    const p = el("p");
    p.append(el("b", "", label + " "), document.createTextNode(body));
    target.append(p);
  }
  function probabilityDisplay(value) {
    const row = el("div", "probability");
    if (!Number.isInteger(value)) {
      row.append(el("span", "probability-label", "Probability unavailable"));
      return row;
    }
    row.append(el("strong", "probability-value", value + "%"), el("span", "probability-label", "Modeled probability"));
    const track = el("div", "probability-track"), fill = el("div");
    track.setAttribute("aria-hidden", "true");
    fill.style.width = value + "%";
    track.append(fill);
    row.append(track);
    return row;
  }
  function appendFact(parent, fact, zone) {
    const item = el("li", "forecast-fact");
    const url = safeLink(fact.url);
    const title = el(url ? "a" : "span", "", fact.text);
    if (url) {
      title.href = url;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
    }
    item.append(title);
    const date = typeof fact.at === "string" ? fact.at : Number.isFinite(fact.at) ? dateTime(fact.at, zone) : "";
    if (fact.source) item.append(el("small", "hint", [fact.source, fact.via && "via " + fact.via,
      date && (fact.indexed ? "Indexed " : "") + date].filter(Boolean).join(" · ")));
    parent.append(item);
  }
  function renderPaths(report) {
    const box = $("scenarios"), expanded = new Set([...box.querySelectorAll("details[open]")].map(item => item.parentElement.id));
    box.replaceChildren();
    const observed = state.actual, evaluation = E.evaluate(report, observed, state.closes);
    for (const path of report.paths) {
      const title = path.id === "primary" ? "Primary" : "Alternate", status = evaluation[path.id];
      const card = el("article", "card scenario " + path.id);
      card.id = "path-" + path.id; card.tabIndex = -1;
      const line = el("div", "spread"), names = el("div");
      names.append(el("p", "name", title), el("h3", "", directions[path.direction]));
      line.append(names, el("span", "pill" + (["active", "matched"].includes(status.state) ? " green" : status.state === "invalidated" ? " red" : ""), statuses[status.state]));
      const details = el("details", "inner");
      details.open = expanded.has(card.id);
      details.append(el("summary", "", "Conditions and reasoning"));
      const rangeAlternate = path.id === "alternate" && report.paths[0].direction === "range" && report.analysis
        && !report.explanationFromCurrentCharts;
      const reason = describe(path, report.digits, rangeAlternate);
      describeLine(details, "Trigger", reason.trigger); describeLine(details, "Invalidation", reason.invalidation);
      if (!report.brief) details.append(el("p", "", reason.theory));
      const selected = report.aiEvidence?.[path.id];
      const evidence = (selected || report.brief?.scenarioFacts?.[path.id])
        ?.map(id => report.brief?.facts.find(item => item.id === id)).filter(Boolean);
      if (evidence?.length) {
        details.append(el("h4", "facts-heading", selected ? "Evidence selected by browser AI" : "Key facts"));
        const list = el("ul", "forecast-facts");
        for (const item of evidence) appendFact(list, item, report.session.zone);
        details.append(list);
      }
      if (status.errors && (status.errors.high > 0 || status.errors.low < 0)) details.append(el("p", "", "The observed wick exceeded the projected range."));
      card.append(line, probabilityDisplay(report.brief?.probabilities?.[path.id]),
        metrics(path.candle, report.digits, status.errors, observed?.final));
      if (report.brief) card.append(el("p", "scenario-reason", report.brief.reasons[path.id]));
      card.append(details);
      box.append(card);
    }
    if (observed) {
      const card = el("article", "card scenario observed"), line = el("div", "spread"), names = el("div");
      card.id = "path-observed"; card.tabIndex = -1;
      names.append(el("p", "name", "Actual"), el("h3", "", observed.source));
      const confirmed = Object.values(evaluation).some(item => ["matched", "miss"].includes(item.state));
      line.append(names, el("span", "pill" + (observed.final ? " green" : ""), observed.final ? confirmed ? "Session closed" : "Closed · no path confirmed"
        : observed.partial ? "Partial coverage" : "In progress"));
      card.append(line, metrics(observed, report.digits)); box.append(card);
    }
  }
  function renderAssessment(report) {
    const brief = report?.brief;
    $("assessment").hidden = !brief;
    if (!brief) return;
    $("evidence-strength").textContent = brief.evidence;
    $("chart-summary").textContent = brief.chartText;
    $("news-summary").textContent = brief.newsText;
    const model = $("model-summary");
    model.replaceChildren();
    const probabilities = brief.probabilities;
    if (probabilities) {
      const label = el("p", "neither");
      label.append(el("strong", "", probabilities.neither + "%"), document.createTextNode(" neither setup holds at session close"));
      model.append(label);
      if (probabilities.primary < probabilities.alternate) {
        model.append(el("p", "hint", "The analysis favors the primary setup, while more simulated sessions finish with the alternate confirmed."));
      }
      if (brief.chartProbabilities) {
        const base = brief.chartProbabilities;
        model.append(el("p", "hint", "With the same triggers and chart inputs alone, the model estimates " +
          base.primary + "% primary, " + base.alternate + "% alternate and " + base.neither + "% neither."));
      }
      $("probability-note").textContent = "The model simulates " + brief.count.toLocaleString("en") +
        " sessions. The chart range sets volatility. Weighted timeframes and headline direction set the price drift. The percentages count setups that confirm on hourly closes and remain valid at the end. The model rounds to whole percentages. Historical calibration and exact OHLC odds are unavailable.";
    } else {
      $("probability-note").textContent = report.explanationFromCurrentCharts
        ? "The candles were saved by an earlier version. The explanation uses today's uploaded charts. The original evidence needed to estimate probabilities was unavailable."
        : "A probability estimate needs two modeled setups and usable chart direction or momentum.";
      model.append(el("p", "hint", report.explanationFromCurrentCharts ? "Saved forecast · explanation from the current uploads."
        : "Limited inputs for a probability estimate."));
    }
    const ai = $("browser-ai-status");
    const selected = Object.keys(report.aiEvidence || {}).length > 0;
    ai.hidden = false;
    ai.textContent = selected ? "Browser AI selected supporting facts for each scenario."
      : state.aiPending === report ? "Browser AI is reviewing the evidence…" : "The app used its built-in analysis to explain the scenarios.";
  }
  function renderEvidence(report) {
    const box = $("evidence-content"), zone = report.session.zone;
    box.replaceChildren();
    const quoteTime = Number.isFinite(report.quote.time) ? dateTime(report.quote.time, zone) : "Observation time unknown";
    box.append(el("p", "", "Reference " + fixed(report.quote.value, report.digits) + " · " + report.quote.source + " · " + quoteTime),
      el("p", "", report.rangeSource + " · " + fixed(report.range, report.digits) + " price units"));
    if (report.clock) box.append(el("p", "", "Analysis time from " + report.clock + "."));
    const chartFacts = report.brief?.facts.filter(item => item.kind === "chart" && !["chart-price", "chart-range"].includes(item.id));
    if (chartFacts?.length) {
      box.append(el("h3", "facts-heading", "Chart facts"));
      const list = el("ul", "forecast-facts");
      for (const item of chartFacts) appendFact(list, item, zone);
      box.append(list);
    } else if (report.trends.length) {
      box.append(el("p", "", report.trends.join(" · ")));
    }
    const macroFacts = report.brief?.facts.filter(item => item.kind === "macro");
    if (macroFacts?.length) {
      box.append(el("h3", "facts-heading", "Official economic data"));
      const list = el("ul", "forecast-facts");
      for (const item of macroFacts) appendFact(list, item, zone);
      box.append(list);
      box.append(el("p", "hint", "Economic context for the currency. The model uses chart signals, headlines and scheduled events for the percentages."));
    }
    if (report.checked) box.append(el("p", "", report.checked + " intraday bars checked against the matching D1 range."));
    const notes = [...report.notes, ...(report.officialChecks || []).filter(source => !source.ok).map(source => source.name + " data unavailable.")];
    if (notes.length) { const list = el("ul"); list.append(...notes.map(note => el("li", "", note))); box.append(list); }
    const newsCount = report.news.length;
    const officialCount = macroFacts?.length || 0;
    $("evidence-subtitle").textContent = [newsCount && newsCount + " news " + (newsCount === 1 ? "item" : "items"),
      officialCount && officialCount + " economic " + (officialCount === 1 ? "fact" : "facts")].filter(Boolean).join(" · ") || "Chart evidence";
    if (!report.news.some(item => item.kind === "headline") || report.sourceChecks?.some(item => item.name === "Forex Factory" && !item.ok)) {
      const links = el("p");
      for (const [index, [name, href]] of [["FXStreet headlines", "https://www.fxstreet.com/news"],
        ["Forex Factory calendar", "https://www.forexfactory.com/calendar"]].entries()) {
        if (index) links.append(document.createTextNode(" · "));
        const link = el("a", "", name);
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        links.append(link);
      }
      box.append(links);
    }
    for (const item of report.news) {
      const article = el("article", "news-item"), url = safeLink(item.url);
      const title = el(url ? "a" : "strong", "", item.title);
      if (url) { title.href = url; title.target = "_blank"; title.rel = "noopener noreferrer"; }
      const info = [item.source, item.via && "via " + item.via, (item.indexed ? "Indexed " : "") + dateTime(item.at, zone)];
      if (item.kind === "event") info.push(item.inSession ? "During target session" : "Before target session", item.impact && item.impact + " impact");
      const signal = report.analysis?.headlineSignals.find(row => row.title === item.title && row.at === item.at);
      if (signal?.reason) info.push(signal.reason);
      if (item.forecast) info.push("Consensus " + item.forecast);
      if (item.previous) info.push("Prior " + item.previous);
      article.append(title, el("p", "", info.filter(Boolean).join(" · "))); box.append(article);
    }
  }
  function focusPath(id) {
    const card = $("path-" + id);
    if (card) { card.focus({ preventScroll: true }); card.scrollIntoView({ block: "nearest" }); }
  }
  function showResults() {
    $("results").focus({ preventScroll: true });
    $("results").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function plot() {
    const canvas = $("plot"), box = canvas.getBoundingClientRect();
    if (box.width < 10 || box.height < 10) return;
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(box.width * dpr); canvas.height = Math.round(box.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    const report = state.report, actual = state.actual;
    const entries = report ? [...report.paths, ...(actual ? [{ id: "observed", candle: actual }] : [])] : [];
    const high = entries.length ? Math.max(...entries.map(entry => entry.candle.high)) : 1;
    const low = entries.length ? Math.min(...entries.map(entry => entry.candle.low)) : 0;
    const pad = Math.max((high - low) * .12, 3 * 10 ** -(report?.digits ?? 2));
    const top = 20, bottom = box.height - 31, left = 12;
    ctx.font = "11px ui-monospace, monospace"; ctx.textBaseline = "middle";
    const axisWidth = report ? ctx.measureText(fixed(high + pad, report.digits)).width + 18 : 46;
    const axis = box.width - Math.min(axisWidth, box.width * .36);
    const mapY = price => top + (high + pad - price) * (bottom - top) / (high - low + 2 * pad);
    for (let i = 0; i <= 5; i++) {
      const y = top + (bottom - top) * i / 5;
      ctx.strokeStyle = "#263b54";
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(axis, y); ctx.stroke();
      if (report) { ctx.fillStyle = "#a9bbd3"; ctx.fillText(fixed(high + pad - i * (high - low + 2 * pad) / 5, report.digits), axis + 5, y); }
    }
    state.plot = [];
    if (!entries.length) return;
    const spacing = (axis - left) / entries.length, width = Math.min(55, Math.max(18, spacing * .34));
    ctx.strokeStyle = "#7894b4"; ctx.setLineDash([3, 5]);
    ctx.beginPath(); ctx.moveTo(left, mapY(report.quote.value)); ctx.lineTo(axis, mapY(report.quote.value)); ctx.stroke(); ctx.setLineDash([]);
    for (const [i, entry] of entries.entries()) {
      const x = left + spacing * (i + .5), c = entry.candle, color = palette[entry.id];
      const yOpen = mapY(c.open), yClose = mapY(c.close), yTop = Math.min(yOpen, yClose), body = Math.max(3, Math.abs(yClose - yOpen));
      state.plot.push({ x, spacing, id: entry.id });
      ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.fillStyle = entry.id === "observed" ? "#398f7a" : color + "48";
      ctx.beginPath(); ctx.moveTo(x, mapY(c.high)); ctx.lineTo(x, mapY(c.low)); ctx.stroke();
      ctx.fillRect(x - width / 2, yTop, width, body); ctx.strokeRect(x - width / 2, yTop, width, body);
      ctx.beginPath(); ctx.moveTo(x - width / 2 - 6, yOpen); ctx.lineTo(x - width / 2, yOpen);
      ctx.moveTo(x + width / 2, yClose); ctx.lineTo(x + width / 2 + 6, yClose); ctx.stroke();
      ctx.fillStyle = color; ctx.textAlign = "center"; ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText(entry.id === "observed" ? "Actual" : entry.id[0].toUpperCase() + entry.id.slice(1), x, box.height - 13);
    }
  }
  function render() {
    const report = state.report;
    renderAssessment(report);
    for (const id of ["new-analysis", "results", "actual", "evidence", "legend", "report-note"]) $(id).hidden = !report;
    $("workspace").classList.toggle("with-results", !!report);
    refreshAnalyze();
    $("report-state").className = "pill" + (state.mode === "locked" ? " green" : report ? " amber" : "");
    $("report-state").textContent = state.mode === "locked" ? "Locked" : "Historical";
    if (!report) {
      $("scenarios").replaceChildren(); $("report-time").textContent = "Next trading session"; plot(); return;
    }
    const zone = report.session.zone;
    $("pair-chip").hidden = false;
    $("pair-chip").textContent = report.ticker || E.display(report.symbol);
    $("report-time").textContent = report.session.date + " · " + dateTime(report.session.start, zone) + " to " + dateTime(report.session.end, zone);
    $("report-note").textContent = zone + " · Cutoff " + dateTime(report.cutoff, zone) + (state.actual ? " · Δ is actual minus projected." : " · Prices are estimates.");
    $("actual-subtitle").textContent = state.actual ? (state.actual.final ? "Closed " : "Observed through ") + dateTime(state.actual.time, zone)
      : "Awaiting an observed candle";
    renderPaths(report); renderEvidence(report);
    $("legend").replaceChildren(...[...report.paths.map(path => path.id), ...(state.actual ? ["observed"] : [])]
      .map(id => button(id === "observed" ? "Actual" : id[0].toUpperCase() + id.slice(1), "btn legend " + id, () => focusPath(id))));
    plot();
  }

  function acceptActual(result, source) {
    const candle = result.candle;
    if (!E.valid(candle)) throw Error("The actual candle has inconsistent OHLC.");
    if (state.actual?.final && !candle.final) throw Error("A final candle is already recorded.");
    if (state.actual?.source === source && state.actual.time > candle.time) throw Error("The latest observation is already displayed.");
    state.actual = { ...candle, source }; state.closes = result.closes; save(); render();
  }
  async function manualActual() {
    try {
      const report = state.report;
      const { start, end, zone } = report.session;
      const clock = await readClock();
      if (state.report !== report) return;
      const time = E.time(val("actual-time"), zone), final = $("actual-final").checked;
      if (!Number.isFinite(time) || time < start || time > clockNow(clock) + 1000 || final !== (time >= end)) {
        throw Error("Enter an observation inside the session, or mark a closing observation at or after its end.");
      }
      const candle = { time: Math.min(time, end), final, ...Object.fromEntries(E.fields.map(key => [key, E.price(val("actual-" + key))])) };
      if (!E.valid(candle)) throw Error("Enter valid OHLC. The high and low must contain Open and Close.");
      const source = "Reviewed broker OHLC";
      const hours = new Map(state.actual?.source === source ? state.closes.map(item => [item.end, item.close]) : []);
      if (val("h1-close") || val("h1-time")) {
        const close = E.price(val("h1-close")), hour = E.time(val("h1-time"), zone);
        if (!close || !Number.isFinite(hour) || hour < start + E.HOUR || hour > candle.time || (hour - start) % E.HOUR !== 0) {
          throw Error("Enter a completed H1 close and its matching hour end inside the observed session.");
        }
        hours.set(hour, close);
      }
      if ([...hours.values()].some(close => close > candle.high || close < candle.low)) throw Error("The actual wick must contain the recorded H1 closes.");
      acceptActual({ candle, closes: [...hours].map(([end, close]) => ({ end, close })) }, source);
      put("h1-close", ""); put("h1-time", "");
      message("actual-status", final ? "Final OHLC compared against the locked targets." : "Actual candle updated.", "good");
    } catch (error) { message("actual-status", error.message, "error"); }
  }
  function reset() {
    state.report = null; state.actual = null; state.closes = []; state.mode = "";
    state.aiReport = null; state.aiPending = null;
    state.manualNews = []; renderManualNews();
    for (const slot of filledSlots()) URL.revokeObjectURL(slot.image.src);
    state.slots = E.frames.map(tf => newSlot(tf));
    invalidateReadings();
    for (const id of ["actual-time", "h1-time", "h1-close", ...E.fields.map(key => "actual-" + key)]) put(id, "");
    put("zone", defaults.zone); put("rollover", defaults.rollover);
    $("actual-final").checked = false; $("actual").open = false;
    $("optional-info").open = false;
    put("extra-news", "");
    message("analysis-status"); message("actual-status"); message("chart-status"); message("extra-chart-status");
    message("news-status"); showSetup(); renderSlots(); render();
  }
  function listen(id, name, handler) { $(id).addEventListener(name, handler); }
  for (const id of ["zone", "rollover"]) listen(id, "change", showSetup);
  listen("new-analysis", "click", reset);
  listen("analyze", "click", generate);
  listen("extra-files", "change", event => {
    const files = [...event.target.files];
    event.target.value = "";
    void chooseImages(files);
  });
  listen("accept-charts", "click", acceptCharts);
  listen("close-crop", "click", () => $("crop-dialog").close());
  for (const side of sides) listen("trim-" + side, "input", cropPreview);
  listen("save-crop", "click", () => {
    if (state.cropSlot?.image) { state.cropSlot.trim = trimValues(); invalidateReadings(); renderSlots(); }
    $("crop-dialog").close(); message("chart-status", "Crop applied for image reading.", "good");
  });
  listen("calendar-file", "change", event => { const file = event.target.files[0]; event.target.value = ""; void importCalendar(file); });
  listen("add-news", "click", addNews);
  listen("update-actual", "click", manualActual);
  listen("plot", "click", event => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const entry = state.plot.find(item => Math.abs(item.x - x) < item.spacing / 2);
    if (entry) focusPath(entry.id);
  });
  if (window.ResizeObserver) new ResizeObserver(plot).observe($("chart-box"));
  else window.addEventListener("resize", plot);
  state.slots = E.frames.map(tf => newSlot(tf));
  put("zone", defaults.zone); put("rollover", defaults.rollover);
  message("analysis-status");
  renderSlots(); showSetup(); render();
})();
