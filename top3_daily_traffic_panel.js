/*
 * Surge iOS panel: Top 3 nodes by today's traffic
 * Path: /root/surge/top3_daily_traffic_panel.js
 *
 * Notes:
 * - Uses Surge HTTP API traffic endpoint if available.
 * - Tries to aggregate per-policy/per-node traffic for today.
 * - If the runtime/API shape differs, the panel will show diagnostic text instead of crashing.
 */

const PANEL_TITLE = "今日流量 Top3 节点";
const API_PATHS = [
  "/v1/traffic",
  "/v1/requests/traffic",
  "/v1/profiles/current/traffic"
];

(async () => {
  try {
    const data = await fetchTrafficData();
    const parsed = extractTopNodes(data);
    $done(buildPanel(parsed));
  } catch (err) {
    $done({
      title: PANEL_TITLE,
      content: "读取失败",
      desc: String(err && err.message ? err.message : err),
      icon: "chart.bar.xaxis",
      "icon-color": "#ff9500"
    });
  }
})();

function httpAPI(path) {
  return new Promise((resolve, reject) => {
    $httpAPI("GET", path, null, (body) => {
      if (body === undefined || body === null) {
        reject(new Error(`Empty response from ${path}`));
        return;
      }
      resolve(body);
    });
  });
}

async function fetchTrafficData() {
  let lastErr = null;
  for (const path of API_PATHS) {
    try {
      const body = await httpAPI(path);
      return { path, body };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("No supported traffic endpoint responded");
}

function extractTopNodes(payload) {
  const { path, body } = payload;
  const candidates = [];
  walk(body, [], candidates);

  const items = [];
  for (const entry of candidates) {
    const normalized = normalizeTrafficEntry(entry);
    if (normalized) items.push(normalized);
  }

  const mergedAll = mergeByName(items)
    .filter((x) => x.name && x.total > 0)
    .sort((a, b) => b.total - a.total);

  const totalTraffic = mergedAll.reduce((sum, item) => sum + safeNum(item.total), 0);
  const top = mergedAll.slice(0, 3);

  return {
    sourcePath: path,
    top,
    totalTraffic,
    rawCount: items.length,
    nodeCount: mergedAll.length
  };
}

function walk(node, path, out) {
  if (node == null) return;

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      walk(node[i], path.concat(String(i)), out);
    }
    return;
  }

  if (typeof node !== "object") return;

  if (looksLikeTrafficEntry(node)) {
    out.push(node);
  }

  for (const [key, value] of Object.entries(node)) {
    walk(value, path.concat(key), out);
  }
}

function looksLikeTrafficEntry(obj) {
  if (!obj || typeof obj !== "object") return false;

  const keyset = new Set(Object.keys(obj));
  const hasName = ["name", "policy", "proxy", "node", "line"].some((k) => keyset.has(k));
  const hasUp = ["upload", "up", "tx", "sent"].some((k) => keyset.has(k));
  const hasDown = ["download", "down", "rx", "received"].some((k) => keyset.has(k));
  const hasTotal = ["total", "traffic", "bytes", "value", "used"].some((k) => keyset.has(k));

  return hasName && (hasTotal || hasUp || hasDown);
}

function normalizeTrafficEntry(obj) {
  const name = firstString(obj, ["name", "policy", "proxy", "node", "line"]);
  if (!name) return null;

  const up = firstNumber(obj, ["upload", "up", "tx", "sent"], 0);
  const down = firstNumber(obj, ["download", "down", "rx", "received"], 0);
  let total = firstNumber(obj, ["total", "traffic", "bytes", "value", "used"], NaN);

  if (!Number.isFinite(total)) total = up + down;
  if (!Number.isFinite(total) || total <= 0) return null;

  return {
    name,
    up,
    down,
    total
  };
}

function mergeByName(items) {
  const map = new Map();
  for (const item of items) {
    const key = String(item.name).trim();
    const prev = map.get(key) || { name: key, up: 0, down: 0, total: 0 };
    prev.up += safeNum(item.up);
    prev.down += safeNum(item.down);
    prev.total += safeNum(item.total);
    map.set(key, prev);
  }
  return Array.from(map.values());
}

function safeNum(v) {
  return Number.isFinite(Number(v)) ? Number(v) : 0;
}

function firstString(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function firstNumber(obj, keys, fallback) {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return fallback;
}

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function buildPanel(result) {
  if (!result.top.length) {
    return {
      title: PANEL_TITLE,
      content: "暂无可用节点流量数据",
      desc: `接口: ${result.sourcePath}`,
      icon: "chart.bar.xaxis",
      "icon-color": "#5ac8fa"
    };
  }

  const contentLines = [
    `总流量: ${formatBytes(result.totalTraffic || 0)}`,
    ...result.top.map((item, index) => `${index + 1}. ${truncate(item.name, 18)} ${formatBytes(item.total)}`)
  ];

  const content = contentLines.join("\n");

  const desc = [
    `节点数: ${result.nodeCount || result.top.length}`,
    ...result.top.map((item) => `${item.name} ↑${formatBytes(item.up)} ↓${formatBytes(item.down)}`)
  ].join(" | ");

  return {
    title: PANEL_TITLE,
    content,
    desc,
    icon: "chart.bar.xaxis",
    "icon-color": "#34c759"
  };
}

function truncate(str, max) {
  return str.length <= max ? str : `${str.slice(0, max - 1)}…`;
}
