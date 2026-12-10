// 独播库（dbku.tv）Conflux Extension
//
// 站点结构（MacCMS / myui 主题）：
// - 首页与分类页、搜索页的卡片都是 /voddetail/{id}.html 锚点（title + data-original 海报）
// - 分类浏览走 /vodshow/{type}-----------.html，翻页 /vodshow/{type}--------{page}---.html
// - 搜索 GET /vodsearch/-------------.html?wd=关键词
// - 详情页按 <div id="playlist{sid}"> 分源给出 /vodplay/{id}-{sid}-{nid}.html 选集
// - 播放页 var player_data = {...}，url 按 encrypt 解码：2 = base64 + 百分号解码
//
// 条目 ref.source 统一 "custom"：详情 ref.id 是 /voddetail/{id}.html，
// 每集 ref.id 是 /vodplay/{id}-{sid}-{nid}.html，playback 两种都认。

var BASE_URL = "https://www.dbku.tv";
var USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
var REQUEST_TIMEOUT_MS = 20000;
var MAX_CARD_ITEMS = 60;

var BROWSER_HEADERS = {
  "User-Agent": USER_AGENT,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
};

var CATEGORIES = [
  { value: "home", title: "首页", typeId: null },
  { value: "movie", title: "电影", typeId: 1 },
  { value: "tv", title: "连续剧", typeId: 2 },
  { value: "variety", title: "综艺", typeId: 3 },
  { value: "anime", title: "动漫", typeId: 4 },
  { value: "cn", title: "陆剧", typeId: 13 },
  { value: "twth", title: "台泰剧", typeId: 14 },
  { value: "jpkr", title: "日韩剧", typeId: 15 },
  { value: "short", title: "短剧", typeId: 21 },
];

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
    throw ExtensionError({ code: "unavailable", message: "无法访问独播库：" + describeError(error), retryable: true });
  }
  var status = response && typeof response.status === "number" ? response.status : 0;
  if (status !== 200) {
    throw ExtensionError({
      code: status === 404 ? "not_found" : "unavailable",
      message: "独播库返回异常状态（HTTP " + status + "）。",
      retryable: status !== 404,
    });
  }
  var text = response && typeof response.data === "string" ? response.data : "";
  if (!text) {
    throw ExtensionError({ code: "unavailable", message: "独播库返回了空页面。", retryable: true });
  }
  return text;
}

// ========== 卡片解析（首页 / 分类 / 搜索共用） ==========

function parseCards(html, mediaTypeHint) {
  var items = [];
  var seen = {};
  var re = /<a\b[^>]*href="\/voddetail\/(\d+)\.html"[^>]*>/g;
  var m;
  while ((m = re.exec(html)) !== null) {
    var id = m[1];
    var tag = m[0];
    var title = attr(tag, "title");
    var poster = attr(tag, "data-original");
    // 锚点内部（到 </a> 为止）找状态文字与评分
    var closeIdx = html.indexOf("</a>", re.lastIndex);
    var inner = closeIdx > re.lastIndex ? html.slice(re.lastIndex, closeIdx) : "";
    var remarks = "";
    var rm = /pic-text[^>]*>([^<]*)</.exec(inner);
    if (rm) remarks = trim(decodeEntities(rm[1]));
    var rating = null;
    var rt = /(\d+(?:\.\d+)?)\s*分/.exec(inner);
    if (rt) rating = parseFloat(rt[1]);
    if (seen[id]) {
      var prev = seen[id];
      if (!prev.images.poster && poster) prev.images.poster = resolveURL(poster);
      if (!prev.subtitle && remarks) prev.subtitle = remarks;
      if (prev.rating === undefined && rating !== null) prev.rating = rating;
      continue;
    }
    if (!title && !poster) continue;
    var item = {
      ref: { source: "custom", id: "/voddetail/" + id + ".html" },
      title: title || ("影片 " + id),
      images: {},
    };
    if (mediaTypeHint) item.ref.mediaType = mediaTypeHint;
    if (poster) item.images.poster = resolveURL(poster);
    if (remarks) item.subtitle = remarks;
    if (rating !== null) item.rating = rating;
    seen[id] = item;
    items.push(item);
    if (items.length >= MAX_CARD_ITEMS) break;
  }
  return items;
}

// ========== 分类与分页 ==========

function categoryFrom(params) {
  var value = params && params.category ? String(params.category) : "home";
  for (var i = 0; i < CATEGORIES.length; i++) {
    if (CATEGORIES[i].value === value) return CATEGORIES[i];
  }
  return CATEGORIES[0];
}

function pageNumberFromToken(token) {
  if (!token) return 1;
  if (typeof token.page === "number" && token.page > 0) return token.page;
  return 1;
}

function showPath(typeId, page) {
  if (page <= 1) return "/vodshow/" + typeId + "-----------.html";
  return "/vodshow/" + typeId + "--------" + page + "---.html";
}

function totalPagesFrom(html, typeId) {
  var max = 1;
  var re = new RegExp("/vodshow/" + typeId + "--------(\\d+)---\\.html", "g");
  var m;
  while ((m = re.exec(html)) !== null) {
    var n = parseInt(m[1], 10);
    if (n > max) max = n;
  }
  return max;
}

async function loadCategoryPage(ctx, category, page) {
  if (!category.typeId) {
    var home = await fetchHTML(ctx, "/");
    return { items: parseCards(home, null), pages: 1 };
  }
  var html = await fetchHTML(ctx, showPath(category.typeId, page));
  var hint = category.typeId === 1 ? "movie" : "tv";
  return { items: parseCards(html, hint), pages: totalPagesFrom(html, category.typeId) };
}

// ========== 详情解析 ==========

var DETAIL_RE = /^\/voddetail\/(\d+)\.html$/;
var PLAY_RE = /^\/vodplay\/(\d+)-(\d+)-(\d+)\.html$/;

function metaField(text, label, terminators) {
  var stop = terminators && terminators.length ? "(?=" + terminators.join("|") + "|$)" : "(?=$)";
  var m = new RegExp(label + "：\\s*([\\s\\S]{1,120}?)" + stop).exec(text);
  return m ? trim(m[1]) : "";
}

// 从详情页解析每个源在指定集数上的播放页路径：{ sid: playPath }
function playTargetsForEpisode(html, vodId, nid) {
  var targets = {};
  var blockRe = /id="playlist(\d+)"/g;
  var starts = [];
  var m;
  while ((m = blockRe.exec(html)) !== null) {
    starts.push({ sid: parseInt(m[1], 10), index: m.index });
  }
  for (var i = 0; i < starts.length; i++) {
    var end = i + 1 < starts.length ? starts[i + 1].index : html.length;
    var block = html.slice(starts[i].index, Math.min(end, starts[i].index + 200000));
    var linkRe = new RegExp("/vodplay/" + vodId + "-" + starts[i].sid + "-" + nid + "\\.html");
    if (linkRe.test(block)) {
      targets[starts[i].sid] = "/vodplay/" + vodId + "-" + starts[i].sid + "-" + nid + ".html";
    }
  }
  return targets;
}

function parseDetail(html, ref) {
  var idm = DETAIL_RE.exec(ref.id);
  var vodId = idm ? idm[1] : "";
  var text = stripTags(html);

  var title = "";
  var tm = /<title>([^<]*)<\/title>/.exec(html);
  if (tm) title = trim(decodeEntities(tm[1]).replace(/\s*线上看\s*-\s*独播库.*$/, ""));
  if (!title) title = "影片 " + vodId;

  var poster = "";
  var pm = /myui-content__thumb[\s\S]{0,600}?<img[^>]*(?:data-original|src)="([^"]+)"/.exec(html);
  if (pm) poster = resolveURL(pm[1]).replace("/t/p/w300/", "/t/p/w500/");

  var kind = metaField(text, "分类", ["地区：", "年份："]);
  var area = metaField(text, "地区", ["年份：", "更新："]);
  var yearM = /年份：\s*(\d{4})/.exec(text);
  var year = yearM ? yearM[1] : "";
  var updM = /更新：\s*(\d{4}-\d{2}-\d{2})/.exec(text);
  var updated = updM ? updM[1] : "";
  var actors = metaField(text, "主演", ["导演：", "简介："]);
  var director = metaField(text, "导演", ["简介："]);

  var overview = "";
  var om = /<span class="data" style="display: none;">\s*<p>([\s\S]*?)<\/p>/.exec(html);
  if (om) overview = stripTags(om[1]);
  if (!overview) {
    var jm = /简介：([\s\S]{20,1200}?)(?:详情|$)/.exec(text);
    if (jm) overview = trim(jm[1]);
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
  if (updated) subParts.push("更新 " + updated.slice(0, 10));
  if (subParts.length) detail.subtitle = subParts.join(" · ");
  if (year) detail.releaseDate = year;
  if (kind) detail.genres = [{ id: kind, title: kind }];
  var people = [];
  if (actors) {
    actors.split(/[\s,，、]+/).forEach(function (name) {
      name = trim(name);
      if (name && people.length < 10) people.push({ id: name, title: name, role: "主演" });
    });
  }
  if (director) people.push({ id: director, title: director, role: "导演" });
  if (people.length) detail.people = people;

  // 选集：按 playlist 分源
  var episodes = [];
  var blockRe = /id="playlist(\d+)"/g;
  var starts = [];
  var bm;
  while ((bm = blockRe.exec(html)) !== null) {
    starts.push({ sid: parseInt(bm[1], 10), index: bm.index });
  }
  for (var i = 0; i < starts.length; i++) {
    var end = i + 1 < starts.length ? starts[i + 1].index : html.length;
    var block = html.slice(starts[i].index, Math.min(end, starts[i].index + 200000));
    var linkRe = new RegExp('<a[^>]*href="(/vodplay/' + vodId + "-" + starts[i].sid + '-(\\d+)\\.html)"[^>]*>([\\s\\S]*?)</a>', "g");
    var lm;
    while ((lm = linkRe.exec(block)) !== null) {
      var nid = parseInt(lm[2], 10);
      var epTitle = stripTags(lm[3]) || ("第" + nid + "集");
      // 集名带上剧名：Conflux 只把集标题当作弹幕匹配的 fileName，
      // 光秃秃的「第N集」匹配不到弹幕，必须让标题自带剧名。
      if (title && epTitle.indexOf(title) !== 0) epTitle = title + " " + epTitle;
      episodes.push({
        season: starts[i].sid,
        episode: nid,
        title: epTitle,
        ref: { source: "custom", id: lm[1] },
      });
    }
  }
  episodes.sort(function (a, b) { return a.season - b.season || a.episode - b.episode; });
  if (episodes.length) detail.episodes = episodes;
  return detail;
}

// ========== 播放解析 ==========

// 从播放页提取 player_data JSON（大括号配平，兼容字符串内的括号）
function parsePlayerData(html) {
  var key = "player_data";
  var idx = html.indexOf(key);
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

  // 从详情页枚举所有源在这一集上的播放页
  var targets = {};
  try {
    var detailHTML = await fetchHTML(ctx, "/voddetail/" + vodId + ".html");
    targets = playTargetsForEpisode(detailHTML, vodId, nidWanted);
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
      name: "线路 " + sid,
      url: url,
      headers: { "Referer": BASE_URL + playPath, "User-Agent": USER_AGENT },
    });
  }
  return sources;
}

// ========== 扩展 handlers ==========

async function loadWidget(ctx, input) {
  var category = categoryFrom(input && input.params ? input.params : {});
  var page = pageNumberFromToken(input ? input.page : null);
  var parsed = await loadCategoryPage(ctx, category, page);
  var result = { items: parsed.items };
  if (parsed.pages > 1 && page < parsed.pages) {
    result.next = { type: "page", page: page + 1 };
  }
  return result;
}

async function loadList(ctx, input) {
  // List Tabs：App 传入 input.tab（分类 value）时优先于 widget 实例的 params
  var category = input && input.tab
    ? categoryFrom({ category: String(input.tab) })
    : categoryFrom(input && input.params ? input.params : {});
  var page = pageNumberFromToken(input ? input.page : null);
  var parsed = await loadCategoryPage(ctx, category, page);
  var result = { items: parsed.items };
  if (parsed.pages > page) {
    result.next = { page: page + 1 };
  }
  return result;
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
  return { items: parseCards(html, null) };
}

function placeholderItem(id, title, subtitle, poster, mediaType) {
  return {
    ref: { source: "custom", id: "/voddetail/" + id + ".html", mediaType: mediaType },
    title: title,
    subtitle: subtitle,
    images: { poster: poster },
  };
}

function placeholderContent() {
  return {
    items: [
      placeholderItem("149953", "兰香如故", "更新至10集", "https://image.tmdb.org/t/p/w300/kfurXRMH1ZkUoyT5HN72zLTQxzZ.jpg", "tv"),
      placeholderItem("149832", "早春晴朗", "更新至12集", "https://image.tmdb.org/t/p/w300/o4I2aVl0KsXKZt5djqUE0Z5YWhH.jpg", "tv"),
      placeholderItem("149845", "接招吧！制作人", "全12集", "https://image.tmdb.org/t/p/w300/l0gTWERX7OPS4pGU9arcVLwDJu7.jpg", "tv"),
    ],
  };
}

// ========== 包定义 ==========

definePackage({
  id: "sixian.dbku",
  title: "独播库",
  description: "独播库（dbku.tv）在线影视：电影、连续剧、综艺、动漫、陆剧、日韩剧、台泰剧、短剧分类浏览、搜索、详情与在线播放。",
  author: "sixian",
  site: "https://www.dbku.tv",
  icon: "https://maoxiaofan-t.github.io/conflux-sub/dbku.png",
  version: "1.1.0",
  engine: 1,
  permissions: {
    network: ["https://www.dbku.tv"],
  },
  settings: [],
  extensions: [
    {
      type: "widget",
      id: "latest",
      title: "独播库",
      description: "浏览独播库的最新资源，可在实例里选择分类。",
      template: "poster-grid",
      header: "list",
      ref: { source: "custom", id: "browse" },
      cache: { ttlSeconds: 600 },
      params: [
        {
          name: "category",
          title: "分类",
          type: "select",
          default: "home",
          options: CATEGORIES.map(function (c) { return { title: c.title, value: c.value }; }),
        },
      ],
      resolveTitle: function (ctx, input) {
        var category = categoryFrom((input && input.params) || {});
        return category.value === "home" ? "独播库" : "独播库 · " + category.title;
      },
      placeholderData: placeholderContent(),
      load: async function (ctx, input) {
        return loadWidget(ctx, input);
      },
    },
    {
      type: "list",
      id: "browse",
      title: "独播库",
      description: "独播库分类列表。",
      style: "grid",
      accepts: { sources: ["custom"] },
      search: { id: "main" },
      cache: { ttlSeconds: 600 },
      tabs: async function (ctx, input) {
        var tabs = CATEGORIES.map(function (c) { return { id: c.value, title: c.title }; });
        return { tabs: tabs, default: categoryFrom(input && input.params ? input.params : {}).value };
      },
      load: async function (ctx, input) {
        return loadList(ctx, input);
      },
    },
    {
      type: "search",
      id: "main",
      title: "独播库",
      description: "搜索独播库站点。",
      cache: { ttlSeconds: 1800 },
      search: async function (ctx, input) {
        return searchExtension(ctx, input);
      },
    },
    {
      type: "detail",
      id: "main",
      title: "独播库详情",
      description: "读取独播库详情页的标题、简介、演职员和剧集列表。",
      accepts: { sources: ["custom"] },
      load: async function (ctx, input) {
        return loadDetail(ctx, input);
      },
    },
    {
      type: "playback",
      id: "main",
      title: "独播库线路",
      description: "从独播库播放页解析在线播放线路。",
      accepts: { sources: ["custom"] },
      sources: async function (ctx, input) {
        return playbackSources(ctx, input);
      },
    },
  ],
});
