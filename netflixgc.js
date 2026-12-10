// 奈飞工厂（netflixgc.com）Conflux Extension
//
// 站点结构（MacCMS / dsn2 主题）：
// - 首页板块是静态 HTML，卡片为 <a class="public-list-exp" href="/voddetail/{id}.html">
//   （title 属性 + 内嵌 img 的 data-src 海报）；搜索页 /vodsearch/-------------.html?wd= 同样是静态结果
// - 注意：/vodshow 分类页的网格由 JS 加载，纯 HTTP 抓不到，因此本包的浏览 = 首页板块 + 搜索
// - 详情页：源标签是 swiper-slide（蓝光-4 / 1080P-3 等，带集数角标），
//   每源一个 anthology-list-box，内含 /vodplay/{id}-{sid}-{nid}.html 选集
// - 播放页 player_aaaa={...}，url 按 encrypt 解码：2 = base64 + 百分号解码
//
// 条目 ref.source 统一 "custom"：详情 ref.id 是 /voddetail/{id}.html，
// 每集 ref.id 是 /vodplay/{id}-{sid}-{nid}.html，playback 两种都认。

var BASE_URL = "https://www.netflixgc.com";
var USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
var REQUEST_TIMEOUT_MS = 20000;
var MAX_CARD_ITEMS = 60;

var BROWSER_HEADERS = {
  "User-Agent": USER_AGENT,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
};

// ========== 文本与 URL 工具 ==========

var HTML_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…",
  mdash: "—", ndash: "–", middot: "·",
};

function trim(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/^\s+|\s+$/g, "");
}

function decodeEntities(value) {
  if (!value) return "";
  return String(value).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, function (match, name) {
    if (name.charAt(0) === "#") {
      var code = name.charAt(1) === "x" || name.charAt(1) === "X"
        ? parseInt(name.slice(2), 16)
        : parseInt(name.slice(1), 10);
      if (isNaN(code) || code <= 0) return match;
      try { return String.fromCharCode(code); } catch (error) { return match; }
    }
    var entity = HTML_ENTITIES[name.toLowerCase()];
    return entity === undefined ? match : entity;
  });
}

function stripTags(value) {
  if (!value) return "";
  var text = String(value)
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|td|span|a)>/gi, " ")
    .replace(/<[^>]*>/g, "");
  text = decodeEntities(text);
  return trim(text.replace(/\s+/g, " "));
}

function truncate(value, limit) {
  var text = trim(value);
  if (text.length <= limit) return text;
  return text.slice(0, limit) + "...";
}

function attr(tag, name) {
  var m = new RegExp(name + '="([^"]*)"').exec(tag);
  return m ? decodeEntities(m[1]) : "";
}

function resolveURL(value) {
  var url = trim(value);
  if (!url) return "";
  if (url.indexOf("http://") === 0 || url.indexOf("https://") === 0) return url;
  if (url.indexOf("//") === 0) return "https:" + url;
  if (url.indexOf("/") === 0) return BASE_URL + url;
  return BASE_URL + "/" + url;
}

// 纯 JS base64 解码（运行时不保证有 atob）
function base64Decode(input) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var str = String(input).replace(/[^A-Za-z0-9+/=]/g, "");
  var output = "";
  var i = 0;
  while (i < str.length) {
    var e1 = chars.indexOf(str.charAt(i++));
    var e2 = chars.indexOf(str.charAt(i++));
    var e3 = chars.indexOf(str.charAt(i++));
    var e4 = chars.indexOf(str.charAt(i++));
    if (e1 < 0 || e2 < 0) break;
    output += String.fromCharCode((e1 << 2) | (e2 >> 4));
    if (e3 >= 0 && str.charAt(i - 2) !== "=") {
      output += String.fromCharCode(((e2 & 15) << 4) | (e3 >> 2));
    }
    if (e4 >= 0 && str.charAt(i - 1) !== "=") {
      output += String.fromCharCode(((e3 & 3) << 6) | e4);
    }
  }
  return output;
}

function percentDecode(value) {
  var text = String(value);
  try { return decodeURIComponent(text); } catch (error) {
    try { return unescape(text); } catch (e2) { return text; }
  }
}

// MacCMS 播放地址解码：encrypt 0 明文 / 1 百分号 / 2 base64+百分号
function decodePlayURL(raw, encrypt) {
  var url = trim(raw);
  if (!url) return "";
  if (url.indexOf("$") !== -1) {
    var parts = url.split("$");
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].indexOf("http") === 0 || parts[i].indexOf("%") !== -1 || parts[i].indexOf("aHR") === 0) {
        url = parts[i];
        break;
      }
    }
  }
  if (encrypt === 2 || (encrypt !== 1 && url.indexOf("http") !== 0 && /^[A-Za-z0-9+/=]{24,}$/.test(url))) {
    var decoded = base64Decode(url);
    if (decoded) url = percentDecode(decoded);
  } else if (encrypt === 1) {
    url = percentDecode(url);
  } else if (url.indexOf("http") !== 0 && url.indexOf("%") !== -1) {
    url = percentDecode(url);
  }
  return trim(url);
}

// ========== HTTP ==========

function describeError(error) {
  if (!error) return "未知错误";
  if (typeof error === "string") return error;
  return error.message || String(error);
}

async function fetchHTML(ctx, path, options) {
  var url = path.indexOf("http") === 0 ? path : BASE_URL + path;
  var config = { headers: BROWSER_HEADERS, timeoutMs: REQUEST_TIMEOUT_MS };
  if (options && options.query) config.query = options.query;
  var response;
  try {
    response = await ctx.http.get(url, config);
  } catch (error) {
    throw ExtensionError({ code: "unavailable", message: "无法访问奈飞工厂：" + describeError(error), retryable: true });
  }
  var status = response && typeof response.status === "number" ? response.status : 0;
  if (status !== 200) {
    throw ExtensionError({
      code: status === 404 ? "not_found" : "unavailable",
      message: "奈飞工厂返回异常状态（HTTP " + status + "）。",
      retryable: status !== 404,
    });
  }
  var text = response && typeof response.data === "string" ? response.data : "";
  if (!text) {
    throw ExtensionError({ code: "unavailable", message: "奈飞工厂返回了空页面。", retryable: true });
  }
  return text;
}

// ========== 卡片解析（首页 / 搜索共用） ==========

function parseCards(html) {
  var items = [];
  var seen = {};
  function addItem(id, title, poster, genre) {
    if (seen[id]) {
      var prev = seen[id];
      if (!prev.images.poster && poster) prev.images.poster = poster;
      if (!prev.subtitle && genre) prev.subtitle = genre;
      return;
    }
    if (!title && !poster) return;
    var item = {
      ref: { source: "custom", id: "/voddetail/" + id + ".html" },
      title: title || ("影片 " + id),
      images: {},
    };
    if (poster) item.images.poster = poster;
    if (genre) item.subtitle = genre;
    seen[id] = item;
    items.push(item);
  }
  // 第一遍：正式卡片 public-list-exp（海报在内嵌 img 的 data-src）
  var re = /<a\b[^>]*class="[^"]*public-list-exp[^"]*"[^>]*href="\/voddetail\/(\d+)\.html"[^>]*>/g;
  var m;
  while ((m = re.exec(html)) !== null) {
    if (items.length >= MAX_CARD_ITEMS) break;
    var closeIdx = html.indexOf("</a>", re.lastIndex);
    var inner = closeIdx > re.lastIndex ? html.slice(re.lastIndex, closeIdx) : "";
    var poster = "";
    var im = /<img[^>]*(?:data-src|data-original)="([^"]+)"/.exec(inner);
    if (im) poster = resolveURL(im[1]);
    var genre = "";
    var gm = /public-prt[^>]*>([^<]*)</.exec(inner);
    if (gm) genre = trim(decodeEntities(gm[1]));
    addItem(m[1], attr(m[0], "title"), poster, genre);
  }
  // 第二遍：其它带 title/data-src 的详情锚点（首页轮播等）补漏
  var re2 = /<a\b[^>]*href="\/voddetail\/(\d+)\.html"[^>]*>/g;
  while ((m = re2.exec(html)) !== null) {
    if (items.length >= MAX_CARD_ITEMS) break;
    if (seen[m[1]]) continue;
    var tag = m[0];
    var title2 = attr(tag, "title");
    var poster2 = attr(tag, "data-original") || attr(tag, "data-src");
    if (!poster2) {
      var close2 = html.indexOf("</a>", re2.lastIndex);
      var inner2 = close2 > re2.lastIndex ? html.slice(re2.lastIndex, close2) : "";
      var im2 = /<img[^>]*(?:data-src|data-original)="([^"]+)"/.exec(inner2);
      if (im2) poster2 = im2[1];
    }
    addItem(m[1], title2, poster2 ? resolveURL(poster2) : "", "");
  }
  // 第三遍：搜索结果式卡片（标题在 h3.slide-info-title，海报在锚点之前的 img）
  var re3 = /<a\b[^>]*href="\/voddetail\/(\d+)\.html"[^>]*>\s*<h3 class="slide-info-title[^"]*">([^<]*)<\/h3>/g;
  while ((m = re3.exec(html)) !== null) {
    if (items.length >= MAX_CARD_ITEMS) break;
    if (seen[m[1]]) continue;
    var back = html.slice(Math.max(0, m.index - 900), m.index);
    var bim = /<img[^>]*(?:data-src|data-original)="([^"]+)"[^>]*>/g;
    var bLast = null;
    var bx;
    while ((bx = bim.exec(back)) !== null) bLast = bx;
    var ahead = html.slice(re3.lastIndex, re3.lastIndex + 600);
    var rk = /slide-info-remarks[^>]*>([^<]*)</.exec(ahead);
    var item3 = {
      ref: { source: "custom", id: "/voddetail/" + m[1] + ".html" },
      title: trim(decodeEntities(m[2])),
      images: {},
    };
    if (bLast) item3.images.poster = resolveURL(bLast[1]);
    if (rk) item3.subtitle = trim(decodeEntities(rk[1]));
    seen[m[1]] = item3;
    items.push(item3);
  }
  return items;
}

// ========== 详情解析 ==========

var DETAIL_RE = /^\/voddetail\/(\d+)\.html$/;
var PLAY_RE = /^\/vodplay\/(\d+)-(\d+)-(\d+)\.html$/;

function metaField(text, label, terminators) {
  var stop = terminators && terminators.length ? "(?=" + terminators.join("|") + "|$)" : "(?=$)";
  var m = new RegExp(label + "：\\s*([\\s\\S]{1,120}?)" + stop).exec(text);
  return m ? trim(m[1].replace(/^[：:]\s*/, "")) : "";
}

// 源名（按页面顺序）与每源的集数表：{ names: [...], bySid: { sid: [{nid, path, title}] } }
function parseSourcesAndEpisodes(html, vodId) {
  var names = [];
  var firstBox = html.indexOf("anthology-list-box");
  var headSeg = firstBox > 0 ? html.slice(0, firstBox) : html;
  var tabRe = /<a class="swiper-slide[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  var tm;
  while ((tm = tabRe.exec(headSeg)) !== null) {
    var raw = tm[1].replace(/<span class="badge">[\s\S]*?<\/span>/g, "");
    var name = stripTags(raw);
    if (name && name.length <= 16) names.push(name);
  }
  var bySid = {};
  var linkRe = new RegExp('<a[^>]*href="(/vodplay/' + vodId + '-(\\d+)-(\\d+)\\.html)"[^>]*>([\\s\\S]*?)</a>', "g");
  var lm;
  while ((lm = linkRe.exec(html)) !== null) {
    var sid = parseInt(lm[2], 10);
    var nid = parseInt(lm[3], 10);
    if (!bySid[sid]) bySid[sid] = [];
    var dup = false;
    for (var i = 0; i < bySid[sid].length; i++) {
      if (bySid[sid][i].nid === nid) { dup = true; break; }
    }
    if (dup) continue;
    bySid[sid].push({ nid: nid, path: lm[1], title: stripTags(lm[4]) || ("第" + nid + "集") });
  }
  // 源标签可能多于源数（页面里还有别的 swiper），取最靠近选集区的一组
  var sidCount = Object.keys(bySid).length;
  if (sidCount > 0 && names.length > sidCount) {
    names = names.slice(names.length - sidCount);
  }
  return { names: names, bySid: bySid };
}

function sourceName(names, sid) {
  if (names && names[sid - 1]) return names[sid - 1];
  return "线路 " + sid;
}

function parseDetail(html, ref) {
  var idm = DETAIL_RE.exec(ref.id);
  var vodId = idm ? idm[1] : "";
  var text = stripTags(html);

  var title = "";
  var kind = "";
  var tm = /<title>([^<]*)<\/title>/.exec(html);
  if (tm) {
    var tparts = decodeEntities(tm[1]).split("_");
    title = trim(tparts[0]);
    if (tparts.length > 1) kind = trim(tparts[1].replace(/\s*-\s*奈飞工厂.*$/, ""));
  }
  if (!title) title = "影片 " + vodId;

  var poster = "";
  var pm = /<img[^>]*(?:data-src|src)="(https?:\/\/[^"]*(?:upload\/vod|image\.baidu\.com)[^"]*)"/.exec(html);
  if (pm) poster = decodeEntities(pm[1]);

  var actors = metaField(text, "主演", ["导演：", "年份：", "剧情"]);
  var director = metaField(text, "导演", ["年份：", "剧情"]);
  var yearM = /年份：\s*(\d{4})/.exec(text);
  var year = yearM ? yearM[1] : "";
  var area = metaField(text, "地区", ["类型：", "年份：", "剧情"]);
  var genreText = metaField(text, "类型", ["年份：", "剧情", "主演："]);

  var overview = "";
  var oi = text.indexOf("剧情介绍");
  if (oi >= 0) {
    var seg = text.slice(oi + 4, oi + 1400);
    var stops = ["播放列表", "相关推荐", "猜你喜欢", "影片评论", "下载"];
    var cut = seg.length;
    stops.forEach(function (s) {
      var j = seg.indexOf(s);
      if (j > 0 && j < cut) cut = j;
    });
    overview = trim(seg.slice(0, cut));
  }
  if (!overview) {
    var md = /<meta name="description" content="([^"]+)"/.exec(html);
    if (md) overview = trim(decodeEntities(md[1]).replace(/^[\s　]+/, ""));
  }
  // 站点有把别片的状态文字混进简介的情况：开头带更新状态的不是简介，宁缺毋滥
  if (overview && /更新至|更新第|已完结|HD中字/.test(overview.slice(0, 30))) {
    overview = "";
  }

  var mediaType = kind === "电影" ? "movie" : "tv";
  var detail = {
    ref: { source: "custom", id: ref.id, mediaType: mediaType },
    title: title,
    images: {},
    overview: truncate(overview, 2000),
  };
  if (poster) { detail.images.poster = poster; detail.images.backdrop = poster; }
  var subParts = [];
  if (year) subParts.push(year);
  if (area) subParts.push(area);
  if (kind) subParts.push(kind);
  if (subParts.length) detail.subtitle = subParts.join(" · ");
  if (year) detail.releaseDate = year;
  if (genreText) {
    detail.genres = genreText.split(/[\s,，、\/]+/).filter(function (g) { return g; }).slice(0, 5)
      .map(function (g) { return { id: g, title: g }; });
  }
  var people = [];
  if (actors) {
    actors.split(/[,\s，、]+/).forEach(function (name) {
      name = trim(name);
      if (name && people.length < 10) people.push({ id: name, title: name, role: "主演" });
    });
  }
  if (director) people.push({ id: director, title: director, role: "导演" });
  if (people.length) detail.people = people;

  var parsed = parseSourcesAndEpisodes(html, vodId);
  var episodes = [];
  Object.keys(parsed.bySid).forEach(function (sidKey) {
    var sid = parseInt(sidKey, 10);
    parsed.bySid[sidKey].forEach(function (ep) {
      episodes.push({
        season: sid,
        episode: ep.nid,
        // 集名带上剧名：Conflux 只把集标题当作弹幕匹配的 fileName，
        // 光秃秃的「第N集」匹配不到弹幕，必须让标题自带剧名。
        title: title && ep.title.indexOf(title) !== 0 ? title + " " + ep.title : ep.title,
        ref: { source: "custom", id: ep.path },
      });
    });
  });
  episodes.sort(function (a, b) { return a.season - b.season || a.episode - b.episode; });
  if (episodes.length) detail.episodes = episodes;
  return detail;
}

// ========== 播放解析 ==========

// 从播放页提取 player_aaaa JSON（大括号配平，兼容字符串内的括号）
function parsePlayerData(html) {
  var idx = html.indexOf("player_aaaa");
  if (idx < 0) return null;
  var start = html.indexOf("{", idx);
  if (start < 0) return null;
  var depth = 0;
  var inStr = false;
  var esc = false;
  for (var i = start; i < html.length; i++) {
    var ch = html.charAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === "\"") inStr = false;
    } else if (ch === "\"") {
      inStr = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); } catch (error) { return null; }
      }
    }
  }
  return null;
}

async function playbackSources(ctx, input) {
  var ref = input && input.ref ? input.ref : null;
  if (!ref || !ref.id) {
    throw ExtensionError({ code: "invalid_params", message: "缺少条目地址", retryable: false });
  }
  var vodId = null;
  var sidWanted = 1;
  var nidWanted = 1;
  var pm = PLAY_RE.exec(ref.id);
  var dm = DETAIL_RE.exec(ref.id);
  if (pm) {
    vodId = pm[1];
    sidWanted = parseInt(pm[2], 10);
    nidWanted = parseInt(pm[3], 10);
  } else if (dm) {
    vodId = dm[1];
    if (typeof input.season === "number" && input.season > 0) sidWanted = input.season;
    if (typeof input.episode === "number" && input.episode > 0) nidWanted = input.episode;
  } else {
    throw ExtensionError({ code: "invalid_params", message: "无法识别的条目地址：" + ref.id, retryable: false });
  }

  // 从详情页枚举所有源在这一集上的播放页（并拿到源名）
  var targets = {};
  var names = [];
  try {
    var detailHTML = await fetchHTML(ctx, "/voddetail/" + vodId + ".html");
    var parsed = parseSourcesAndEpisodes(detailHTML, vodId);
    names = parsed.names;
    Object.keys(parsed.bySid).forEach(function (sidKey) {
      var sid = parseInt(sidKey, 10);
      parsed.bySid[sidKey].forEach(function (ep) {
        if (ep.nid === nidWanted) targets[sid] = ep.path;
      });
    });
  } catch (error) {
    targets = {};
  }
  if (!targets[sidWanted]) {
    targets[sidWanted] = "/vodplay/" + vodId + "-" + sidWanted + "-" + nidWanted + ".html";
  }

  var sids = Object.keys(targets).map(function (k) { return parseInt(k, 10); }).sort(function (a, b) { return a - b; });
  var sources = [];
  for (var i = 0; i < sids.length; i++) {
    var sid = sids[i];
    var playPath = targets[sid];
    var playHTML;
    try {
      playHTML = await fetchHTML(ctx, playPath);
    } catch (error) {
      continue;
    }
    var data = parsePlayerData(playHTML);
    if (!data || !data.url) continue;
    var url = decodePlayURL(data.url, typeof data.encrypt === "number" ? data.encrypt : 0);
    if (url.indexOf("http") !== 0) continue;
    sources.push({
      id: "line-" + sid,
      name: sourceName(names, sid),
      url: url,
      headers: { "Referer": BASE_URL + playPath, "User-Agent": USER_AGENT },
    });
  }
  return sources;
}

// ========== 扩展 handlers ==========

async function loadHome(ctx) {
  var html = await fetchHTML(ctx, "/");
  return { items: parseCards(html) };
}

async function loadDetail(ctx, input) {
  var ref = input && input.ref ? input.ref : null;
  if (!ref || !ref.id || !DETAIL_RE.test(ref.id)) {
    throw ExtensionError({ code: "invalid_params", message: "缺少条目地址", retryable: false });
  }
  var html = await fetchHTML(ctx, ref.id);
  return parseDetail(html, ref);
}

async function searchExtension(ctx, input) {
  var query = trim(input && input.query ? input.query : "");
  if (!query) return { items: [] };
  var html = await fetchHTML(ctx, "/vodsearch/-------------.html", { query: { wd: query } });
  return { items: parseCards(html) };
}

function placeholderContent() {
  return {
    items: [
      {
        ref: { source: "custom", id: "/voddetail/80498.html", mediaType: "movie" },
        title: "弗兰肯斯坦",
        subtitle: "恐怖",
        images: { poster: "https://img1.wsyzy.org/upload/vod/20251129-1/061df7e2975211d55afacb13b54dbc20.jpg" },
      },
      {
        ref: { source: "custom", id: "/voddetail/152825.html", mediaType: "tv" },
        title: "爱·回家之三代同糖",
        subtitle: "连续剧",
        images: { poster: "https://image.baidu.com/search/down?url=https://p.bfp261112.com/upload/vod/20260810-1/0ca27f1b6bae0828755acae39875abe2.webp" },
      },
    ],
  };
}

// ========== 包定义 ==========

definePackage({
  id: "sixian.netflixgc",
  title: "奈飞工厂",
  description: "奈飞工厂（netflixgc.com）在线影视：首页推荐浏览、搜索、详情与在线播放（分类页为 JS 加载，本包以首页板块 + 搜索为主）。",
  author: "sixian",
  site: "https://www.netflixgc.com",
  icon: "https://maoxiaofan-t.github.io/conflux-sub/netflixgc.png",
  version: "1.0.1",
  engine: 1,
  permissions: {
    network: ["https://www.netflixgc.com"],
  },
  requestRules: [
    { host: "*.wsyzy.org", headers: { Referer: "https://www.netflixgc.com/" } },
  ],
  settings: [],
  extensions: [
    {
      type: "widget",
      id: "latest",
      title: "奈飞工厂",
      description: "奈飞工厂首页推荐（Netflix 与欧美剧为主）。",
      template: "poster-grid",
      header: "list",
      ref: { source: "custom", id: "browse" },
      cache: { ttlSeconds: 600 },
      resolveTitle: function (ctx, input) {
        return "奈飞工厂";
      },
      placeholderData: placeholderContent(),
      load: async function (ctx, input) {
        return loadHome(ctx);
      },
    },
    {
      type: "list",
      id: "browse",
      title: "奈飞工厂",
      description: "奈飞工厂首页推荐全屏列表。",
      style: "grid",
      accepts: { sources: ["custom"] },
      search: { id: "main" },
      cache: { ttlSeconds: 600 },
      load: async function (ctx, input) {
        return loadHome(ctx);
      },
    },
    {
      type: "search",
      id: "main",
      title: "奈飞工厂",
      description: "搜索奈飞工厂站点。",
      cache: { ttlSeconds: 1800 },
      search: async function (ctx, input) {
        return searchExtension(ctx, input);
      },
    },
    {
      type: "detail",
      id: "main",
      title: "奈飞工厂详情",
      description: "读取奈飞工厂详情页的标题、简介、演职员和剧集列表。",
      accepts: { sources: ["custom"] },
      load: async function (ctx, input) {
        return loadDetail(ctx, input);
      },
    },
    {
      type: "playback",
      id: "main",
      title: "奈飞工厂线路",
      description: "从奈飞工厂播放页解析在线播放线路。",
      accepts: { sources: ["custom"] },
      sources: async function (ctx, input) {
        return playbackSources(ctx, input);
      },
    },
  ],
});
