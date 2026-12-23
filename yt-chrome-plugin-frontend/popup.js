// popup.js: the Sentiment Insights panel.
// The YouTube Data API key is not in this file. Each person saves their own on the options page
// (options.html); it is read here from chrome.storage.local and sent only to Google.
// Every element is built with textContent, so comment text is never parsed as HTML.

document.addEventListener("DOMContentLoaded", async () => {
  const out = document.getElementById("output");
  const API_URL = "http://localhost:5000";
  const ORDER = ["1", "0", "-1"];
  const NAME = { "1": "Positive", "0": "Neutral", "-1": "Negative" };

  const el = (tag, props = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) k === "text" ? (n.textContent = v) : n.setAttribute(k, v);
    for (const c of [].concat(kids)) n.append(c);
    return n;
  };
  const glyph = (s) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "g"); svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#g${s}`); svg.append(use); return svg;
  };
  const optionsButton = (label, cls = "btn") => {
    const b = el("button", { class: cls, type: "button", text: label });
    b.addEventListener("click", () => chrome.runtime.openOptionsPage());
    return b;
  };
  const section = (title, ...kids) => { const s = el("section", { class: "sec" }, [el("h2", { text: title }), ...kids]); out.append(s); return s; };
  const status = el("p", { class: "status", role: "status" });
  // A problem the person can act on: what happened, then what to do about it.
  const problem = (what, why, action) => {
    status.replaceChildren(what, el("span", { class: "why", text: why }));
    status.classList.add("err");
    if (!status.isConnected) out.append(status);
    if (action) out.append(action);
  };

  // 1. A key first: without one nothing can be read.
  const { ytApiKey } = await chrome.storage.local.get("ytApiKey");
  if (!ytApiKey) {
    out.append(el("p", { class: "status", text: "Add your own YouTube Data API key to start. It stays in this browser." }), optionsButton("Add your key"));
    return;
  }

  // 2. A video page.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const match = ((tab && tab.url) || "").match(/^https:\/\/(?:www\.)?youtube\.com\/watch\?v=([\w-]{11})/);
  if (!match) { out.append(el("p", { class: "status", text: "Open a YouTube video, then click the extension again." })); return; }

  const videoId = match[1];
  const read = el("span");
  out.append(el("p", { class: "meta" }, [el("span", { text: `Video ${videoId}` }), read]), status);

  status.textContent = "Reading comments…";
  const fetched = await fetchComments(videoId, ytApiKey);
  if (!fetched) return;
  const { comments, stoppedEarly } = fetched;
  if (comments.length === 0) { status.textContent = "This video has no comments yet."; return; }
  status.textContent = `Labelling ${comments.length} comments…`;
  const predictions = await getSentimentPredictions(comments);
  if (!predictions) return;

  // The same figures as before, computed the same way (including the two-step rounding of the mood score).
  const counts = { "1": 0, "0": 0, "-1": 0 };
  let scoreSum = 0;
  predictions.forEach((p) => { counts[p.sentiment]++; scoreSum += parseInt(p.sentiment); });
  const total = comments.length;
  const people = new Set(comments.map((c) => c.authorId)).size;
  const words = comments.reduce((s, c) => s + c.text.split(/\s+/).filter((w) => w.length > 0).length, 0);
  const avgWords = (words / total).toFixed(2);
  const avgScore = (scoreSum / total).toFixed(2);
  const mood = (((parseFloat(avgScore) + 1) / 2) * 10).toFixed(2);

  status.remove();
  read.textContent = `${total} comments read`;
  if (stoppedEarly) out.append(el("p", { class: "note", text: `YouTube stopped answering after ${total} comments, so these figures cover those only.` }));

  // The split, leading. Each segment carries its word.
  const share = (k) => (100 * counts[k]) / total;
  const bar = el("div", { class: "bar", role: "img", "aria-label": ORDER.map((k) => `${NAME[k]} ${share(k).toFixed(1)}%`).join(", ") });
  const under = el("div", { class: "under" });
  for (const k of ORDER.filter((k) => counts[k] > 0)) {
    const seg = el("div", { class: `seg bg${k}`, "data-k": k }, [el("span", { class: "in" }, [glyph(k), NAME[k]])]);
    seg.style.flex = `${counts[k]} 1 0`;
    bar.append(seg);
  }
  section("The split", bar, under, el("ul", { class: "key" }, ORDER.map((k) => el("li", { class: `s${k}` }, [
    glyph(k), NAME[k], el("span", { class: "p", text: `${share(k).toFixed(1)}%` }), el("span", { class: "k", text: String(counts[k]) }),
  ]))));
  await document.fonts.ready;
  placeSplitLabels(bar, under);

  // Mood, smaller, with what 0 and 10 mean.
  section("Mood",
    el("p", { class: "mood" }, [el("b", { text: mood }), el("span", { class: "of", text: "out of 10" })]),
    el("p", { class: "note", text: "0 means every comment is negative, 10 means every one is positive." }),
    el("p", { class: "facts" }, [el("span", { class: "num", text: String(total) }), " comments from ", el("span", { class: "num", text: String(people) }),
      " people, ", el("span", { class: "num", text: avgWords }), " words long on average."]));

  // Month by month: each month's share of each label, and how many comments the month had.
  section("Month by month", ...monthRows(predictions));

  // Words, drawn by the local server in one ink colour.
  const cloud = el("div");
  section("Words people used", cloud);
  await showImage(cloud, "generate_wordcloud", { comments: comments.map((c) => c.text) }, "The words used most, sized by how often they appear.");

  // First 25 comments.
  section("First 25 comments", el("ol", {}, predictions.slice(0, 25).map((p) => el("li", { class: "row" }, [
    el("span", { class: `l s${p.sentiment}` }, [glyph(p.sentiment), NAME[p.sentiment]]),
    el("p", { class: `t t${p.sentiment}` }, [el("mark", { text: p.comment })]),
  ]))));

  out.append(el("div", { class: "foot" }, [
    el("p", { class: "note", text: "Labelled by the model on your computer, in English only. Treat it as a first read, not a verdict." }),
    optionsButton("Change your YouTube key", "link"),
  ]));

  // ---------------------------------------------------------------------------------------------
  function placeSplitLabels(bar, under) {
    const used = [];  // [left, right] per line under the bar, so two outside labels never overlap
    for (const seg of bar.children) {
      const inner = seg.querySelector(".in");
      if (inner.scrollWidth <= seg.clientWidth) continue;      // fits inside its segment
      inner.remove();
      const k = seg.dataset.k;
      const lab = el("span", { class: `s${k}` }, [glyph(k), NAME[k]]);
      under.append(lab); under.classList.add("has");
      const w = lab.offsetWidth, barW = bar.clientWidth;
      const rightAlign = seg.offsetLeft + seg.offsetWidth / 2 > barW / 2;
      const left = rightAlign ? Math.min(barW, seg.offsetLeft + seg.offsetWidth) - w : seg.offsetLeft;
      let line = 0;
      while ((used[line] || []).some(([a, b]) => left < b + 8 && left + w > a - 8)) line++;
      (used[line] = used[line] || []).push([left, left + w]);
      lab.style.left = `${Math.max(0, left)}px`; lab.style.top = `${5 + line * 18}px`;
      under.style.height = `${22 + line * 18}px`;
    }
  }

  function monthRows(preds) {
    const key = (ts) => ts.slice(0, 7);                    // "2026-06": the calendar month, in UTC like the server
    const seen = [...new Set(preds.map((p) => key(p.timestamp)))].sort();
    const months = [];
    for (let [y, m] = seen[0].split("-").map(Number); ; ) {   // every month from first to last, empty ones included
      const id = `${y}-${String(m).padStart(2, "0")}`; months.push(id);
      if (id === seen[seen.length - 1]) break;
      if (++m > 12) { m = 1; y++; }
    }
    const tally = Object.fromEntries(months.map((m) => [m, { n: 0, "1": 0, "0": 0, "-1": 0 }]));
    preds.forEach((p) => { const t = tally[key(p.timestamp)]; t.n++; t[p.sentiment]++; });
    const label = (id) => new Date(`${id}-01T00:00:00Z`).toLocaleString("en", { month: "short", timeZone: "UTC" });
    const long = (id) => new Date(`${id}-01T00:00:00Z`).toLocaleString("en", { month: "short", year: "numeric", timeZone: "UTC" });

    const grid = el("div", { class: "months", role: "table", "aria-label": "Each month's share of positive, neutral and negative comments, in percent, and the number of comments" });
    grid.style.setProperty("--m", months.length);
    grid.append(el("span", { class: "mh", role: "columnheader" }), ...months.map((m) => el("span", { class: "mh", role: "columnheader", text: label(m) })));
    for (const k of ORDER) {
      grid.append(el("span", { class: `rl s${k}`, role: "rowheader" }, [glyph(k), NAME[k]]));
      for (const m of months) {
        const t = tally[m], pct = t.n ? Math.round((100 * t[k]) / t.n) : null;
        const cell = el("span", { class: "cell", role: "cell" }, [el("span", { class: `v${pct ? "" : " z"}`, text: pct === null ? "–" : String(pct) })]);
        if (pct) { const b = el("i", { class: `bg${k}` }); b.style.height = `${Math.max(2, pct * 0.3)}px`; cell.append(b); }
        grid.append(cell);
      }
    }
    grid.append(el("span", { class: "rl c", role: "rowheader", text: "Comments" }), ...months.map((m) => el("span", { class: "cnt", role: "cell", text: String(tally[m].n) })));
    const range = months.length > 1 ? `${long(months[0])} to ${long(months[months.length - 1])}` : long(months[0]);
    return [el("p", { class: "cap", text: `Share of each month's comments, in percent. ${range}.` }), el("div", { class: "months-wrap" }, [grid])];
  }

  // Reads up to 500 top-level comments, 100 at a time. Never logs the request URL, which carries the key.
  async function fetchComments(videoId, key) {
    const comments = [];
    let pageToken = "";
    while (comments.length < 500) {
      const url = `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${videoId}&maxResults=100&pageToken=${pageToken}&key=${encodeURIComponent(key)}`;
      let response, data;
      try {
        response = await fetch(url);
        data = await response.json();
      } catch (error) {
        console.error("Error fetching comments: no answer from YouTube");
        if (comments.length) return { comments, stoppedEarly: true };
        problem("Couldn't reach YouTube.", "Check your internet connection, then open the panel again.");
        return null;
      }
      if (!response.ok) {
        const err = data.error || {};
        const reasons = [...(err.errors || []).map((e) => e.reason), ...(err.details || []).map((d) => d.reason)];
        console.error("Error fetching comments:", response.status, reasons.join(", "));
        if (comments.length) return { comments, stoppedEarly: true };
        explainYouTubeError(response.status, reasons);
        return null;
      }
      (data.items || []).forEach((item) => {
        const s = item.snippet.topLevelComment.snippet;
        comments.push({ text: s.textOriginal, timestamp: s.publishedAt, authorId: s.authorChannelId?.value || "Unknown" });
      });
      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
    return { comments, stoppedEarly: false };
  }

  function explainYouTubeError(code, reasons) {
    const has = (...r) => r.some((x) => reasons.includes(x));
    if (has("commentsDisabled")) return problem("Comments are turned off for this video.", "There is nothing to read here. Try another video.");
    if (has("API_KEY_INVALID", "keyInvalid") || (code === 400 && has("badRequest")))
      return problem("YouTube didn't accept your key.", "Check that you copied the whole key, then save it again.", optionsButton("Check your key"));
    if (has("quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "RATE_LIMIT_EXCEEDED"))
      return problem("Your key has used up today's YouTube allowance.", "It resets at midnight Pacific time. Try again after that.");
    if (has("accessNotConfigured", "SERVICE_DISABLED"))
      return problem("Your key can't read YouTube yet.", "Turn on YouTube Data API v3 for the key's project in Google Cloud.", optionsButton("Open key settings"));
    if (has("API_KEY_HTTP_REFERRER_BLOCKED", "API_KEY_SERVICE_BLOCKED", "API_KEY_IP_ADDRESS_BLOCKED", "ipRefererBlocked", "forbidden"))
      return problem("Your key's restrictions block this extension.", "In Google Cloud, allow YouTube Data API v3 for this key and remove website restrictions.", optionsButton("Open key settings"));
    if (has("videoNotFound") || code === 404) return problem("YouTube couldn't find this video.", "It may be private or removed.");
    return problem(`YouTube returned an error (${code}).`, "Try again in a minute.");
  }

  async function getSentimentPredictions(comments) {
    let response;
    try {
      response = await fetch(`${API_URL}/predict_with_timestamps`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comments }) });
    } catch (error) {
      console.error("Error fetching predictions: the local server is not answering");
      problem("The local server isn't running.", `Start it (it listens on ${API_URL}), then open the panel again.`);
      return null;
    }
    try {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      return result;
    } catch (error) {
      console.error("Error fetching predictions:", error.message);
      problem("The local server couldn't label the comments.", "Its window shows the reason. Fix that, then open the panel again.");
      return null;
    }
  }

  async function showImage(box, endpoint, body, alt) {
    try {
      const response = await fetch(`${API_URL}/${endpoint}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Failed to fetch ${endpoint}`);
      box.append(el("img", { class: "chart", src: URL.createObjectURL(await response.blob()), alt }));
    } catch (error) {
      console.error(error.message);
      box.append(el("p", { class: "note", text: "The word cloud couldn't be drawn." }));
    }
  }
});
