/* Vercel Serverless Function: Generación de Copy y Fichas Facebook Marketplace con Groq LLM */

const SPANISH_INVARIANT_TOKENS = new Set([
  "gratis", "menos", "lejos", "plus", "wireless", "bluetooth", "fps", "ips", "abs",
  "ios", "macos", "windows", "gris", "tres", "dos", "seis", "gas", "usb", "usbc",
  "microusb", "ghz", "hz", "mah", "rgb", "led", "lcd", "pcs", "aux", "vga", "hdmi",
  "xlr", "rca", "chasis", "stylus", "status", "bonus", "virus", "campus", "focus",
  "oasis", "dosis", "crisis", "tesis", "analisis", "tenis", "antes", "despues",
  "ademas", "entonces", "apenas", "mientras", "detras", "atras", "lunes", "martes",
  "jueves", "viernes", "bus"
]);

const LOANWORD_PLURAL_TOKENS = new Set([
  "grips", "kits", "sets", "skates", "docks", "leds", "chips", "pads", "packs",
  "fans", "pins", "clips", "plugs", "hubs", "ports", "slots", "keycaps", "earbuds",
  "switches", "caps", "stands", "straps", "mounts"
]);

export function singularizeSpanishToken(rawToken = "") {
  const tok = String(rawToken || "").trim().toLowerCase();
  if (!tok || tok.length < 4 || /^\d/.test(tok) || SPANISH_INVARIANT_TOKENS.has(tok)) {
    return tok;
  }
  if (LOANWORD_PLURAL_TOKENS.has(tok)) {
    return tok.slice(0, -1);
  }
  if (tok.length >= 5 && tok.endsWith("ces")) {
    return tok.slice(0, -3) + "z";
  }
  if (tok.length >= 6 && tok.endsWith("iones")) {
    return tok.slice(0, -2);
  }
  if (tok.length >= 5 && /[aeiou]des$/.test(tok)) {
    return tok.slice(0, -2);
  }
  if (tok.length >= 5 && /[aeiou]nes$/.test(tok)) {
    return tok.slice(0, -2);
  }
  if (tok.length >= 5 && /[aeiou]res$/.test(tok) && !/(?:rr|br|dr|gr|tr|pr|cr|fr)es$/.test(tok)) {
    return tok.slice(0, -2);
  }
  if (tok.length >= 5 && /[aeiou]les$/.test(tok) && !/(?:ll|bl)es$/.test(tok)) {
    return tok.slice(0, -2);
  }
  if (/[aeiou]s$/.test(tok)) {
    return tok.slice(0, -1);
  }
  return tok;
}

const ACCESSORY_STOPWORDS = new Set([
  "de", "del", "para", "con", "en", "la", "el", "los", "las",
  "un", "una", "unos", "unas", "y", "o", "por", "sin", "al",
  "incluye", "adicional", "gratis", "extra"
]);

const ACCESSORY_SYNONYM_MAP = new Map([
  ["dongle", "canon:dongle"],
  ["receptor", "canon:dongle"],
  ["receiver", "canon:dongle"],
  ["transceptor", "canon:dongle"],
  ["grip", "canon:grip"],
  ["grips", "canon:grip"],
  ["agarre", "canon:grip"],
  ["agarres", "canon:grip"],
  ["antideslizante", "canon:grip"],
  ["antideslizantes", "canon:grip"],
  ["cable", "canon:cable"],
  ["cables", "canon:cable"],
  ["paracord", "canon:cable"],
  ["trenzado", "canon:cable"],
  ["trenzada", "canon:cable"],
  ["base", "canon:dock"],
  ["bases", "canon:dock"],
  ["dock", "canon:dock"],
  ["docks", "canon:dock"],
  ["soporte", "canon:dock"],
  ["soportes", "canon:dock"],
  ["estacion", "canon:dock"],
  ["cargador", "canon:charger"],
  ["cargadores", "canon:charger"],
  ["charger", "canon:charger"],
  ["funda", "canon:case"],
  ["fundas", "canon:case"],
  ["carcasa", "canon:case"],
  ["carcasas", "canon:case"],
  ["estuche", "canon:case"],
  ["estuches", "canon:case"],
  ["case", "canon:case"],
  ["skate", "canon:skates"],
  ["skates", "canon:skates"],
  ["glide", "canon:skates"],
  ["glides", "canon:skates"],
  ["patin", "canon:skates"],
  ["patines", "canon:skates"],
  ["pies", "canon:skates"],
  ["teflon", "canon:skates"],
  ["ptfe", "canon:skates"],
  ["manual", "canon:manual"],
  ["manuales", "canon:manual"],
  ["guia", "canon:manual"],
  ["guias", "canon:manual"],
  ["instructivo", "canon:manual"],
  ["sticker", "canon:sticker"],
  ["stickers", "canon:sticker"],
  ["calcomania", "canon:sticker"],
  ["calcomanias", "canon:sticker"],
  ["pegatina", "canon:sticker"],
  ["pegatinas", "canon:sticker"],
  ["bateria", "canon:battery"],
  ["baterias", "canon:battery"],
  ["pila", "canon:battery"],
  ["pilas", "canon:battery"],
  ["bolsa", "canon:pouch"],
  ["bolso", "canon:pouch"],
  ["bolsita", "canon:pouch"],
  ["pouch", "canon:pouch"]
]);

const ACCESSORY_QUALIFIER_TOKENS = new Set([
  "2.4", "2.4g", "24", "ghz", "hz", "usb", "usbc", "inalambrico", "inalambrica",
  "wireless", "negro", "negra", "blanco", "blanca", "rojo", "roja", "azul",
  "original", "protector", "protectora", "protectores", "gaming", "gamer", "carga"
]);

const INTERFACE_QUALIFIER_TOKENS = new Set([
  "usbc", "hdmi", "vga", "displayport", "aux", "lightning", "microusb", "ethernet", "xlr", "rca"
]);

export function normalizeAccessoryText(rawText = "") {
  return String(rawText || "")
    .replace(/^\s*(?:[•\-\*▸►✓✔]\s*|\d+[.)]\s*)+/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]/gu, " ")
    .replace(/^\s*(?:\d+[.)]\s*)+/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(?:usb[\s\-]*c|type[\s\-]*c|tipo[\s\-]*c)\b/g, "usbc")
    .replace(/\bmicro[\s\-]*usb\b/g, "microusb")
    .replace(/\b2\.4\s*g(?:hz)?\b/g, "2.4ghz")
    .replace(/[^a-z0-9.\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeAccessoryInfo(rawText = "") {
  const norm = normalizeAccessoryText(rawText);
  if (!norm) {
    return { norm: "", canonSet: new Set(), coreSet: new Set(), numSet: new Set(), ifaceSet: new Set() };
  }
  const rawTokens = norm.split(/\s+/).filter(Boolean);
  const canonSet = new Set();
  const coreSet = new Set();
  const numSet = new Set();
  const ifaceSet = new Set();

  for (const tok of rawTokens) {
    if (ACCESSORY_STOPWORDS.has(tok)) continue;
    if (tok === "2.4ghz") {
      canonSet.add("2.4");
      canonSet.add("ghz");
      continue;
    }
    const cleanTok = tok.replace(/^\.+|\.+$/g, "");
    if (!cleanTok) continue;
    const singularTok = singularizeSpanishToken(cleanTok);
    const mapped = ACCESSORY_SYNONYM_MAP.get(cleanTok) || ACCESSORY_SYNONYM_MAP.get(singularTok) || singularTok;
    canonSet.add(mapped);
    if (
      !ACCESSORY_QUALIFIER_TOKENS.has(cleanTok) &&
      !ACCESSORY_QUALIFIER_TOKENS.has(singularTok) &&
      !ACCESSORY_QUALIFIER_TOKENS.has(mapped)
    ) {
      coreSet.add(mapped);
    }
    if (INTERFACE_QUALIFIER_TOKENS.has(cleanTok)) {
      ifaceSet.add(cleanTok);
    }
    if (/^\d+(?:[a-z]+)?$/.test(cleanTok) && !/^(?:2\.4|24|5|5\.0|5\.3|5\.4|3\.0|2\.0)$/.test(cleanTok)) {
      numSet.add(cleanTok);
    }
  }

  return {
    norm,
    canonSet,
    coreSet: coreSet.size > 0 ? coreSet : canonSet,
    numSet,
    ifaceSet
  };
}

export function areAccessoriesEquivalent(aText = "", bText = "") {
  const a = tokenizeAccessoryInfo(aText);
  const b = tokenizeAccessoryInfo(bText);
  if (!a.norm || !b.norm) return false;
  if (a.norm === b.norm) return true;

  if (a.numSet.size > 0 && b.numSet.size > 0) {
    const sameNums = a.numSet.size === b.numSet.size && [...a.numSet].every(n => b.numSet.has(n));
    if (!sameNums) return false;
  }

  if (a.ifaceSet.size > 0 && b.ifaceSet.size > 0) {
    const ifaceMatch = [...a.ifaceSet].some(i => b.ifaceSet.has(i));
    if (!ifaceMatch) return false;
  }

  if (a.coreSet.size === 0 || b.coreSet.size === 0) return false;
  const [smallCore, largeCore] = a.coreSet.size <= b.coreSet.size ? [a.coreSet, b.coreSet] : [b.coreSet, a.coreSet];
  const coreSubset = [...smallCore].every(t => largeCore.has(t));
  if (coreSubset && smallCore.size >= 1) {
    if (smallCore.size === largeCore.size) return true;
    const [smallCanon, largeCanon] = a.canonSet.size <= b.canonSet.size ? [a.canonSet, b.canonSet] : [b.canonSet, a.canonSet];
    if ([...smallCanon].every(t => largeCanon.has(t))) return true;
  }

  return false;
}

function scoreAccessoryDescriptiveness(rawText = "") {
  const norm = normalizeAccessoryText(rawText);
  if (!norm) return 0;
  const tokenCount = norm.split(/\s+/).filter(Boolean).length;
  return tokenCount * 100 + norm.length;
}

export function deduplicateExtrasList(rawExtras) {
  const items = Array.isArray(rawExtras)
    ? rawExtras.map(x => String(x || "").trim().replace(/\.+$/g, "").trim()).filter(Boolean)
    : (typeof rawExtras === "string" && rawExtras.trim()
      ? rawExtras.split(",").map(x => x.trim().replace(/\.+$/g, "").trim()).filter(Boolean)
      : []);

  const out = [];
  for (const item of items) {
    const existingIdx = out.findIndex(prev => areAccessoriesEquivalent(prev, item));
    if (existingIdx >= 0) {
      if (scoreAccessoryDescriptiveness(item) > scoreAccessoryDescriptiveness(out[existingIdx])) {
        out[existingIdx] = item;
      }
      continue;
    }
    out.push(item);
    if (out.length >= 25) break;
  }
  return out;
}

const PKG_EXTRA_EMOJI_RE = /^(?:[•\-\*▸►✓✔]\s*)?((?:\p{Extended_Pictographic}|\uFE0F|\u200D|[\u2600-\u27BF])+)\s*/u;

function getExtraItemEmojiShared(itemText = "") {
  const t = String(itemText || "").toLowerCase();
  if (/base|dock|soporte|stand|torre/i.test(t)) return "🔌";
  if (/carcasa|funda|estuche|case|protector|mica/i.test(t)) return "🛡️";
  if (/dongle|receptor|adaptador|usb|bluetooth|antena/i.test(t)) return "📡";
  if (/cable|cargador|bater[ií]a|pila|fuente/i.test(t)) return "🔋";
  if (/manual|gu[ií]a|tarjeta|sticker/i.test(t)) return "📄";
  return "🎁";
}

function formatExtraBulletShared(itemText = "") {
  const clean = String(itemText || "").trim().replace(/\.+$/g, "").trim();
  if (!clean) return "";
  const cap = clean.charAt(0).toUpperCase() + clean.slice(1);
  return `• ${getExtraItemEmojiShared(clean)} ${cap}`;
}

export function deduplicatePackageLines(lines = []) {
  const out = [];
  for (const rawLine of Array.isArray(lines) ? lines : []) {
    const trimmed = String(rawLine || "").trim();
    if (!trimmed) continue;
    const withoutBullet = trimmed.replace(/^(?:[•\-\*▸►✓✔]\s*|\d+[.)]\s*)+/, "").trim();
    const emojiMatch = withoutBullet.match(PKG_EXTRA_EMOJI_RE);
    const emoji = emojiMatch ? emojiMatch[1].trim() : "";
    const textOnly = (emojiMatch ? withoutBullet.slice(emojiMatch[0].length) : withoutBullet)
      .replace(/^(?:\d+[.)]\s*)+/, "")
      .trim();
    if (!textOnly) continue;

    const existingIdx = out.findIndex(prev => areAccessoriesEquivalent(prev.textOnly, textOnly));
    if (existingIdx >= 0) {
      const prev = out[existingIdx];
      const nextScore = scoreAccessoryDescriptiveness(textOnly);
      const prevScore = scoreAccessoryDescriptiveness(prev.textOnly);
      if (nextScore > prevScore) {
        const chosenEmoji = emoji && emoji !== "🎁" ? emoji : (prev.emoji || getExtraItemEmojiShared(textOnly));
        out[existingIdx] = {
          textOnly,
          emoji: chosenEmoji,
          formatted: `• ${chosenEmoji} ${textOnly.charAt(0).toUpperCase() + textOnly.slice(1)}`
        };
      }
      continue;
    }

    const chosenEmoji = emoji || getExtraItemEmojiShared(textOnly);
    out.push({
      textOnly,
      emoji: chosenEmoji,
      formatted: `• ${chosenEmoji} ${textOnly}`
    });
  }
  return out;
}

const PKG_HEADER_LINE_RE = /^(?:[•\-\*▸✓✔]\s*)?(?:📦\s*)?(?:\*\*)?Contenido\s+del\s+paquete\s*:?(?:\*\*)?$/i;
const SUBGROUP_BOLD_LINE_RE = /^(?:\*\*[^*]+\*\*(?:\s+y\s+\*\*[^*]+\*\*)?:?|__[^_]+__:?)$/i;
const HAS_PKG_HINT_RE = /\b(?:incluye|contenido\s+del\s+paquete|en\s+la\s+caja|paquete\s+incluye|package\s+includes?|in\s+the\s+box|viene\s+con|trae)\b/i;
const BULLET_PREFIX_LINE_RE = /^(?:[•\-\*▸►✓✔]\s+|\d+[.)]\s+)/;
const EMOJI_PREFIX_LINE_RE = /^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|[\u2600-\u27BF])+\s+\S/u;
const ALERT_LINE_RE = /^⚠️\s*Revisar\s+en\s+im[aá]genes\s*:/i;
const SECTION_TITLE_COLON_RE = /^(?:(?:\p{Extended_Pictographic}|\uFE0F|\u200D|[\u2600-\u27BF])+\s+)?[A-ZÁÉÍÓÚÑ0-9\s&·()/-]{4,64}:$/u;
const COMBO_META_LINE_RE = /^(?:[1-6]️⃣\s+\S|📦\s*PACK\s+COMBO\b|💵\s|🔥\s)/u;

function buildBulletCanonicalKey(rawLine = "") {
  const norm = normalizeAccessoryText(rawLine);
  if (!norm) return "";
  const tokens = [];
  for (const tok of norm.split(/\s+/).filter(Boolean)) {
    if (ACCESSORY_STOPWORDS.has(tok)) continue;
    if (tok === "2.4ghz") {
      tokens.push("2.4", "ghz");
      continue;
    }
    const cleanTok = tok.replace(/^\.+|\.+$/g, "");
    if (!cleanTok) continue;
    tokens.push(singularizeSpanishToken(cleanTok));
  }
  if (tokens.length === 0) return norm;
  return Array.from(new Set(tokens)).sort().join("|");
}

function isDeduplicatableBulletLine(trimmedLine, idx, lines) {
  if (!trimmedLine) return false;
  if (PKG_HEADER_LINE_RE.test(trimmedLine) || SUBGROUP_BOLD_LINE_RE.test(trimmedLine)) return false;
  if (ALERT_LINE_RE.test(trimmedLine) || SECTION_TITLE_COLON_RE.test(trimmedLine) || COMBO_META_LINE_RE.test(trimmedLine)) return false;
  if (BULLET_PREFIX_LINE_RE.test(trimmedLine)) return true;
  if (EMOJI_PREFIX_LINE_RE.test(trimmedLine)) {
    // Preservar gancho introductorio inicial (primera línea no vacía antes de secciones/viñetas)
    const isFirstContentLine = lines.slice(0, idx).every(prev => !prev.trim());
    const hasFollowingStructure = lines.slice(idx + 1).some(nxt => {
      const t = nxt.trim();
      return t && (SUBGROUP_BOLD_LINE_RE.test(t) || PKG_HEADER_LINE_RE.test(t) || BULLET_PREFIX_LINE_RE.test(t));
    });
    if (isFirstContentLine && hasFollowingStructure && !/\*\*[^*]+:\*\*/.test(trimmedLine)) {
      return false;
    }
    return true;
  }
  return false;
}

export function deduplicateDescriptionBullets(descText = "") {
  const raw = String(descText || "");
  if (!raw.trim()) return raw;
  const lines = raw.split(/\r?\n/);
  const result = [];
  const seenBullets = new Map();
  let inPackageSection = false;
  let pkgBuffer = [];

  const flushPackageBuffer = () => {
    if (pkgBuffer.length === 0) return;
    const deduped = deduplicatePackageLines(pkgBuffer);
    for (const entry of deduped) {
      result.push(entry.formatted);
    }
    pkgBuffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (PKG_HEADER_LINE_RE.test(trimmed)) {
      flushPackageBuffer();
      inPackageSection = true;
      result.push(line);
      continue;
    }

    if (inPackageSection) {
      if (trimmed && !BULLET_PREFIX_LINE_RE.test(trimmed) && (SUBGROUP_BOLD_LINE_RE.test(trimmed) || SECTION_TITLE_COLON_RE.test(trimmed))) {
        flushPackageBuffer();
        inPackageSection = false;
      } else if (ALERT_LINE_RE.test(trimmed)) {
        flushPackageBuffer();
        result.push(line);
        continue;
      } else if (!trimmed) {
        flushPackageBuffer();
        result.push(line);
        continue;
      } else {
        pkgBuffer.push(trimmed);
        continue;
      }
    }

    if (isDeduplicatableBulletLine(trimmed, i, lines)) {
      const key = buildBulletCanonicalKey(trimmed);
      if (key) {
        if (seenBullets.has(key)) {
          const prevIdx = seenBullets.get(key);
          if (scoreAccessoryDescriptiveness(trimmed) > scoreAccessoryDescriptiveness(result[prevIdx])) {
            result[prevIdx] = line;
          }
          continue;
        }
        seenBullets.set(key, result.length);
      }
    }
    result.push(line);
  }

  flushPackageBuffer();
  return result.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function ensurePackageSectionAndExtras(descText, prodTitle, sourceText, extras = []) {
  const irrelRe = /^(?:[•\-\*▸✓✔]\s*)?(?:origen|pa[ií]s\s+de\s+origen|lugar\s+de\s+origen|procedencia|origin|place\s+of\s+origin|country(?:\s*\/\s*region)?\s+of\s+origin|qu[ií]mic[oa]\s+de\s+alta\s+preocupaci[oó]n|high[- ]concerned\s+chemical|sustancia\s+qu[ií]mica|certificaci[oó]n|certification|cn\s*\(origen\)|mainland\s+china|china\s+continental|env[ií]o\s+desde|ship\s+from|id\s+del\s+art[ií]culo|item\s+id|sku\s+id|ver\s+todos\s+los\s+detalles|manuales\s+del\s+usuario|informaci[oó]n\s+de\s+la\s+tienda|reportar\s+problema|guardar|copiar|(?:fabricado|hecho|manufacturado)\s+en\s+china)\b/i;
  const chinaValRe = /(?:^|:\s*)(?:guangdong|zhejiang|shenzhen|fujian|jiangsu|mainland\s+china|china\s+continental|china)(?:,\s*china)?$/i;

  let out = String(descText || "")
    .split(/\r?\n/)
    .filter(line => {
      const c = line.replace(/^[•\-\*▸✓✔]\s*/, "").trim();
      return !c || (!irrelRe.test(c) && !chinaValRe.test(c));
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const dedupedExtras = deduplicateExtrasList(extras);
  const lines = out ? out.split(/\r?\n/) : [];
  const pkgHeaderIdx = lines.findIndex(l => PKG_HEADER_LINE_RE.test(l.trim()));

  if (pkgHeaderIdx >= 0) {
    const beforeLines = lines.slice(0, pkgHeaderIdx);
    const pkgSectionLines = [];
    const afterLines = [];
    let inAfter = false;
    let hasAlertLine = false;

    for (let i = pkgHeaderIdx + 1; i < lines.length; i++) {
      const rawL = lines[i];
      const trimmed = rawL.trim();
      if (!inAfter && trimmed && !/^[•\-\*▸✓✔]/.test(trimmed) && SUBGROUP_BOLD_LINE_RE.test(trimmed)) {
        inAfter = true;
      }
      if (inAfter) {
        afterLines.push(rawL);
      } else if (/^⚠️\s*Revisar\s+en\s+im[aá]genes\s*:/i.test(trimmed)) {
        hasAlertLine = true;
      } else if (trimmed) {
        pkgSectionLines.push(trimmed);
      }
    }

    const dedupedPkg = deduplicatePackageLines(pkgSectionLines);
    for (const ext of dedupedExtras) {
      const alreadyIncluded = dedupedPkg.some(entry => areAccessoriesEquivalent(entry.textOnly, ext));
      if (!alreadyIncluded) {
        const formatted = formatExtraBulletShared(ext);
        if (formatted) {
          dedupedPkg.push({
            textOnly: ext,
            emoji: getExtraItemEmojiShared(ext),
            formatted
          });
        }
      }
    }

    if (dedupedPkg.length === 0 && dedupedExtras.length === 0 && !HAS_PKG_HINT_RE.test(String(sourceText || ""))) {
      dedupedPkg.push({
        textOnly: "",
        emoji: "⚠️",
        formatted: "⚠️ Revisar en imágenes: [Confirmar accesorios incluidos en la caja]"
      });
    } else if (hasAlertLine && dedupedExtras.length === 0 && !HAS_PKG_HINT_RE.test(String(sourceText || ""))) {
      dedupedPkg.push({
        textOnly: "",
        emoji: "⚠️",
        formatted: "⚠️ Revisar en imágenes: [Confirmar accesorios incluidos en la caja]"
      });
    }

    const rebuilt = [
      ...beforeLines,
      "📦 **Contenido del paquete:**",
      ...dedupedPkg.map(p => p.formatted),
      ...afterLines
    ];
    return deduplicateDescriptionBullets(rebuilt.join("\n"));
  }

  const hasReviewAlert = /⚠️\s*Revisar\s+en\s+im[aá]genes\s*:/i.test(out);
  if (dedupedExtras.length > 0) {
    const pkgLines = [
      `📦 **Contenido del paquete:**`,
      `• 📦 ${prodTitle || "Producto principal"}`,
      ...dedupedExtras.map(formatExtraBulletShared).filter(Boolean)
    ];
    out = `${out}\n\n${pkgLines.join("\n")}`.trim();
  } else if (!HAS_PKG_HINT_RE.test(String(sourceText || "")) && !hasReviewAlert) {
    out = `${out}\n\n📦 **Contenido del paquete:**\n⚠️ Revisar en imágenes: [Confirmar accesorios incluidos en la caja]`.trim();
  }
  return deduplicateDescriptionBullets(out);
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let parsedBody = req.body;
  if (typeof parsedBody === "string") {
    try {
      parsedBody = parsedBody.trim() ? JSON.parse(parsedBody) : {};
    } catch {
      return res.status(400).json({ error: "Invalid JSON request body" });
    }
  }
  const safeBody = (parsedBody && typeof parsedBody === "object") ? parsedBody : {};
  const action = String(safeBody.action || "marketplace-listing");
  const rawInputTitle = safeBody.titulo !== undefined ? safeBody.titulo : safeBody.title;
  const rawInputDesc = safeBody.descripcion_cruda !== undefined ? safeBody.descripcion_cruda : safeBody.description;
  const optionalProductName = String(safeBody.productName || safeBody.optionalProductName || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const scrapedTitleInput = String(safeBody.scrapedTitle || "").replace(/\s+/g, " ").trim().slice(0, 200);
  const rawExtrasInput = safeBody.extras_lista !== undefined ? safeBody.extras_lista : safeBody.extrasList;
  const extrasList = deduplicateExtrasList(rawExtrasInput);
  const title = optionalProductName || String(rawInputTitle || "");
  const description = String(rawInputDesc || "");
  const category = String(safeBody.category || "");
  const brand = String(safeBody.brand || "").trim();
  const variant = String(safeBody.variant || "").trim();
  const priceUsd = Number(safeBody.priceUsd || 0) || 0;
  const priceNio = Number(safeBody.priceNio || 0) || 0;
  const isCombo = Boolean(safeBody.isCombo);
  const comboItems = Array.isArray(safeBody.comboItems) ? safeBody.comboItems : [];
  const GROQ_KEYS = (process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || "")
    .split(",")
    .map(k => k.trim())
    .filter(Boolean);
  const OPENROUTER_KEYS = (process.env.OPENROUTER_API_KEYS || process.env.OPENROUTER_API_KEY || "")
    .split(",")
    .map(k => k.trim())
    .filter(Boolean);
  const OMNIROUTE_KEY = String(process.env.OMNIROUTE_API_KEY || "").trim();

  const requestStartedAt = Date.now();
  const SERVER_BUDGET_MS = 50000;
  const getRemainingBudgetMs = () => Math.max(0, SERVER_BUDGET_MS - (Date.now() - requestStartedAt));

  const IRRELEVANT_SPEC_LINE_RE = /^(?:[•\-\*▸✓✔]\s*)?(?:origen|pa[ií]s\s+de\s+origen|lugar\s+de\s+origen|procedencia|origin|place\s+of\s+origin|country(?:\s*\/\s*region)?\s+of\s+origin|qu[ií]mic[oa]\s+de\s+alta\s+preocupaci[oó]n|high[- ]concerned\s+chemical|sustancia\s+qu[ií]mica|certificaci[oó]n|certification|cn\s*\(origen\)|mainland\s+china|china\s+continental|env[ií]o\s+desde|ship\s+from|id\s+del\s+art[ií]culo|item\s+id|sku\s+id|ver\s+todos\s+los\s+detalles|manuales\s+del\s+usuario|informaci[oó]n\s+de\s+la\s+tienda|reportar\s+problema|guardar|copiar|(?:fabricado|hecho|manufacturado)\s+en\s+china)\b/i;
  const CHINA_ORIGIN_VALUE_RE = /(?:^|:\s*)(?:guangdong|zhejiang|shenzhen|fujian|jiangsu|mainland\s+china|china\s+continental|china)(?:,\s*china)?$/i;
  const NON_MODEL_TOKEN_RE = /^(?:\d+(?:\.\d+)?(?:v|w|hz|khz|mhz|ghz|mah|wh|a|ma|mm|cm|m|g|kg|ml|l|gb|tb|mb|fps|rpm|dpi|db|k|p|hrs?|h|d|s)|(?:pd|qc|ac|dc|usb|typec|c)\d+(?:\.\d+)?(?:w|v|a|ma|hz)|(?:2|3|4|5)(?:en|in)1|\d+x[slm]|[2-9]?x[slm]|\d+pcs?|\d+pack|pack\d+|usb\d*|bt\d*|v\d+|ipx?\d+|rgb|led|lcd|ips|oled|fhd|uhd|hdr\d*|wifi\d*|pd\d*|qc\d*|2d|3d|4d|5d|ps[1-5]|win\d+|ios\d*|gen\d+|typec)$/i;

  function isIrrelevantSpecLine(line) {
    const cleaned = String(line || "").replace(/^[•\-\*▸✓✔]\s*/, "").trim();
    if (!cleaned) return false;
    return IRRELEVANT_SPEC_LINE_RE.test(cleaned) || CHINA_ORIGIN_VALUE_RE.test(cleaned);
  }

  function stripIrrelevantSpecLines(text) {
    return String(text || "")
      .split(/\r?\n/)
      .filter(line => !isIrrelevantSpecLine(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function extractExactModelCode(cleanTitle = "", variantText = "") {
    const pickFrom = (src) => {
      const cleaned = String(src || "").replace(/\b(?:color|talla|size|modelo|model|estilo|style|opci[oó]n|option)\s*:\s*/gi, " ");
      const re = /\b([A-Za-z]{1,6}[- ]?\d{1,5}[A-Za-z0-9\-]{0,6}|\d{1,4}[A-Za-z]{1,4}\d{0,3})\b/g;
      let m;
      while ((m = re.exec(cleaned)) !== null) {
        const raw = m[1].replace(/\s+/g, "").replace(/-+$/, "");
        if (raw.length < 2 || raw.length > 16) continue;
        if (NON_MODEL_TOKEN_RE.test(raw)) continue;
        if (!/[A-Za-z]/.test(raw) || !/\d/.test(raw)) continue;
        return raw.toUpperCase();
      }
      return "";
    };
    return pickFrom(variantText) || pickFrom(cleanTitle);
  }

  function buildProductResearchQuery(cleanTitle = "", detectedBrand = "", variantText = "") {
    const safeBrand = String(detectedBrand || "").trim();
    // Gate estricto: productos genéricos/sin marca usan solo los datos reales de la tienda
    if (!safeBrand || safeBrand.length < 2) {
      return { query: "", brand: "", exactModel: "" };
    }
    const exactModel = extractExactModelCode(cleanTitle, variantText);
    const modelPrefix = exactModel ? (exactModel.match(/^[A-Z]{1,6}/) || [""])[0] : "";
    const cleanedWords = String(cleanTitle || "")
      .replace(/para\s+(?:mujeres|hombres|pc|laptop|ni[ñn]os)(?:\s+y\s+(?:hombres|mujeres))?/gi, " ")
      .replace(/\b(?:en\s+casa|uso\s+dom[eé]stico|nuevo|original|oferta|env[ií]o|gratis|inal[aá]mbric[oa]|bluetooth|usb|con|para|por|del|las|los|una|uno|the|and|for|with|wireless|wired)\b/gi, " ")
      .replace(/[^\wÀ-ÿ\-+ ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ");

    const extraTokens = [];
    const seen = new Set([safeBrand.toLowerCase()]);
    if (exactModel) seen.add(exactModel.toLowerCase());
    for (const tok of cleanedWords) {
      if (!tok || tok.length < 3) continue;
      const low = tok.toLowerCase();
      if (seen.has(low)) continue;
      // Descartar códigos hermanos del mismo prefijo en títulos multi-modelo (ej. KP40 cuando la variante es KP20)
      if (modelPrefix && exactModel && new RegExp(`^${modelPrefix}[- ]?\\d+[A-Za-z0-9]*$`, "i").test(tok) && tok.replace(/[- ]/g, "").toUpperCase() !== exactModel.replace(/-/g, "")) {
        continue;
      }
      seen.add(low);
      extraTokens.push(tok);
      if (extraTokens.length >= 3) break;
    }

    const parts = [`"${safeBrand}"`];
    if (exactModel) {
      parts.push(`"${exactModel}"`);
    } else {
      parts.push(...extraTokens);
    }
    return { query: parts.join(" ").trim(), brand: safeBrand, exactModel };
  }

  function isSnippetMatchingExactProduct(snippet = "", targetBrand = "", exactModel = "") {
    const txt = String(snippet || "");
    if (!txt || !targetBrand) return false;
    if (!txt.toLowerCase().includes(targetBrand.toLowerCase())) return false;
    if (!exactModel) return true;

    const modelParts = exactModel.match(/^([A-Z]{1,6})[- ]?(\d{1,5})([A-Z0-9\-]{0,6})$/i);
    if (!modelParts) {
      return txt.toLowerCase().includes(exactModel.toLowerCase());
    }
    const [, prefix, num, suffix = ""] = modelParts;
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const suffixPattern = esc(suffix).replace(/-/g, "[- ]?");
    const exactRe = new RegExp(`\\b${esc(prefix)}[- ]?${esc(num)}${suffixPattern}\\b`, "gi");
    const exactMatches = txt.match(exactRe) || [];
    if (exactMatches.length === 0) return false;

    const targetNormTail = `${num}${suffix.replace(/-/g, "")}`.toUpperCase();
    const siblingRe = new RegExp(`\\b${esc(prefix)}[- ]?(\\d{1,5}[A-Z0-9]{0,6})\\b`, "gi");
    let siblingCount = 0;
    let m;
    while ((m = siblingRe.exec(txt)) !== null) {
      if (m[1].replace(/[- ]/g, "").toUpperCase() !== targetNormTail) siblingCount++;
    }
    if (siblingCount > exactMatches.length) return false;
    return true;
  }

  function decodeHtmlEntities(str = "") {
    return String(str || "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#x27;|&#39;|&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ");
  }

  async function researchProductSpecs(researchTarget) {
    const query = typeof researchTarget === "string" ? researchTarget : String(researchTarget?.query || "");
    const targetBrand = typeof researchTarget === "string" ? "" : String(researchTarget?.brand || "");
    const exactModel = typeof researchTarget === "string" ? "" : String(researchTarget?.exactModel || "");
    if (!query || query.length < 3 || !targetBrand) return "";
    if (getRemainingBudgetMs() < 2000) return "";

    const collected = [];
    const seen = new Set();
    const pushSnippet = (txt) => {
      const clean = decodeHtmlEntities(String(txt || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
      if (clean.length < 25) return;
      if (!isSnippetMatchingExactProduct(clean, targetBrand, exactModel)) return;
      const key = clean.slice(0, 60).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      collected.push(clean.slice(0, 420));
    };

    // Etapa A: Búsqueda web rápida sin clave (1 llamada Yahoo HTML snippets)
    const yahooTimeoutMs = Math.min(5000, getRemainingBudgetMs());
    if (yahooTimeoutMs >= 800) {
      const yahooCtrl = typeof AbortController === "function" ? new AbortController() : null;
      const yahooTimer = yahooCtrl ? setTimeout(() => yahooCtrl.abort(), yahooTimeoutMs) : null;
      try {
        const yahooUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(`${query} specs features`)}`;
        const yRes = await fetch(yahooUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9,es;q=0.8"
          },
          ...(yahooCtrl ? { signal: yahooCtrl.signal } : {})
        });
        if (yRes.ok) {
          const html = await yRes.text();
          const re = /class="compText[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
          let m;
          while ((m = re.exec(html)) !== null && collected.length < 8) {
            pushSnippet(m[1]);
          }
          if (collected.length < 8) {
            const altRe = /<(?:div|p) class="(?:compText|[^"]*fz-ms)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|p)>/gi;
            while ((m = altRe.exec(html)) !== null && collected.length < 8) {
              pushSnippet(m[1]);
            }
          }
        }
      } catch (_) {
        // Fallo silencioso: pasa a Etapa B (Groq browser_search)
      } finally {
        if (yahooTimer) clearTimeout(yahooTimer);
      }
    }

    let summary = collected.join("\n").slice(0, 2400);

    // Etapa B: Búsqueda web nativa de Groq cuando Yahoo devolvió poco contexto o sin código de modelo exacto
    if (GROQ_KEYS.length > 0 && (summary.length < 900 || !exactModel) && getRemainingBudgetMs() > 3000) {
      const exactLabel = `${targetBrand}${exactModel ? ` ${exactModel}` : ""}`.trim();
      for (const apiKey of GROQ_KEYS) {
        const gTimeoutMs = Math.min(15000, getRemainingBudgetMs());
        if (gTimeoutMs < 2500) break;
        const gCtrl = typeof AbortController === "function" ? new AbortController() : null;
        const gTimer = gCtrl ? setTimeout(() => gCtrl.abort(), gTimeoutMs) : null;
        try {
          const gRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${apiKey}`
            },
            body: JSON.stringify({
              model: "openai/gpt-oss-120b",
              tools: [{ type: "browser_search" }],
              reasoning_effort: "low",
              max_tokens: 1200,
              messages: [
                {
                  role: "user",
                  content: `Research and return a comprehensive bullet list of verified official hardware and technical specifications strictly for the exact product "${exactLabel}". Start your reply with "${exactLabel}:" on the first line (unless replying "NO_VERIFIED_DATA"). Cover all key category specs (for controllers/gamepads: joystick type, button/D-pad switches, triggers and trigger locks, programmable back buttons count, macro support, polling rate, battery mAh, charging dock status by edition/variant, gyroscope, connectivity and compatibility; for audio: driver size, ANC/ENC, codecs, Bluetooth version, battery life, IP rating; for chargers/power: GaN tech, total and per-port wattage, PD/PPS/QC protocols; for networking/appliances/beauty/tools: equivalent core technical specs). Do NOT mix specs from sibling or different models. If you cannot verify the exact model, reply exactly "NO_VERIFIED_DATA". No prices, no country of origin.`
                }
              ]
            }),
            ...(gCtrl ? { signal: gCtrl.signal } : {})
          });
          if (gRes.ok) {
            const gData = await gRes.json();
            const rawGText = String(gData?.choices?.[0]?.message?.content || "")
              .replace(/<think>[\s\S]*?<\/think>/gi, "")
              .replace(/【[^】]+】/g, "")
              .trim();
            const gText = stripIrrelevantSpecLines(rawGText);
            if (gText.length >= 40 && !/NO_VERIFIED_DATA/i.test(gText) && isSnippetMatchingExactProduct(gText, targetBrand, exactModel)) {
              const mergedLines = [];
              const mergedSeen = new Set();
              const addLine = (l) => {
                const cleanLine = String(l || "").trim();
                if (!cleanLine) return;
                const k = cleanLine.replace(/^[•\-\*]\s*/, "").slice(0, 70).toLowerCase();
                if (mergedSeen.has(k)) return;
                mergedSeen.add(k);
                mergedLines.push(cleanLine);
              };
              collected.forEach(addLine);
              gText.split(/\r?\n/).forEach(addLine);
              summary = mergedLines.join("\n").slice(0, 3200);
              break;
            }
          }
        } catch (_) {
          // Rota a la siguiente clave si queda presupuesto
        } finally {
          if (gTimer) clearTimeout(gTimer);
        }
      }
    }

    return summary;
  }

  function extractJsonObject(rawText) {
    if (!rawText || typeof rawText !== "string") return null;
    const stripped = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    try {
      return JSON.parse(stripped);
    } catch (_) {
      const firstBrace = stripped.indexOf("{");
      const lastBrace = stripped.lastIndexOf("}");
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          return JSON.parse(stripped.slice(firstBrace, lastBrace + 1));
        } catch (__) {
          return null;
        }
      }
      return null;
    }
  }

  async function callAiCascade({ messages, temperature = 0.3, maxTokens = 900, expectJson = false }) {
    const groqModels = [
      { model: "qwen/qwen3.8-27b", extra: { reasoning_effort: "none" } },
      { model: "openai/gpt-oss-120b", extra: { reasoning_effort: "low" } },
      { model: "openai/gpt-oss-20b", extra: { reasoning_effort: "low" } }
    ];
    const openRouterModels = [
      "openrouter/free",
      "google/gemma-4-31b-it:free",
      "google/gemma-4-26b-a4b-it:free"
    ];

    const invokeProvider = async ({ url, apiKey, model, headers = {}, extra = {} }) => {
      const attemptTimeoutMs = Math.min(15000, getRemainingBudgetMs());
      if (attemptTimeoutMs < 1500) return null;
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), attemptTimeoutMs) : null;
      try {
        const effectiveMaxTokens = extra.reasoning_effort === "low" ? Math.max(maxTokens, 1600) : maxTokens;
        const body = { model, temperature, max_tokens: effectiveMaxTokens, messages, ...extra };
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`,
            ...headers
          },
          body: JSON.stringify(body),
          ...(controller ? { signal: controller.signal } : {})
        });
        if (!response.ok) {
          console.warn(`Fallo proveedor IA (${model}): HTTP ${response.status}`);
          return null;
        }
        const data = await response.json();
        const rawContent = data?.choices?.[0]?.message?.content || "";
        const content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        if (!content) return null;
        if (expectJson) {
          const parsed = extractJsonObject(content);
          if (!parsed || typeof parsed !== "object") return null;
          return { content, parsed };
        }
        return { content, parsed: null };
      } catch (err) {
        console.warn(`Fallo proveedor IA (${model}):`, err.message);
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    for (const apiKey of GROQ_KEYS) {
      for (const { model, extra } of groqModels) {
        if (getRemainingBudgetMs() < 1500) return null;
        const out = await invokeProvider({
          url: "https://api.groq.com/openai/v1/chat/completions",
          apiKey,
          model,
          extra
        });
        if (out) return { ...out, provider: "groq", model };
      }
    }

    for (const apiKey of OPENROUTER_KEYS) {
      for (const model of openRouterModels) {
        if (getRemainingBudgetMs() < 1500) return null;
        const out = await invokeProvider({
          url: "https://openrouter.ai/api/v1/chat/completions",
          apiKey,
          model,
          headers: {
            "HTTP-Referer": "https://meltydeays-wired-club.vercel.app",
            "X-Title": "MeltyDeays Wired Club"
          }
        });
        if (out) return { ...out, provider: "openrouter", model };
      }
    }

    if (OMNIROUTE_KEY && getRemainingBudgetMs() >= 1500) {
      const out = await invokeProvider({
        url: "https://omniroute-ai-gateway-u9zh.onrender.com/v1/chat/completions",
        apiKey: OMNIROUTE_KEY,
        model: "combo/fast-review"
      });
      if (out) return { ...out, provider: "omniroute", model: "combo/fast-review" };
    }

    return null;
  }

  // MODO 1: Limpieza y estructuración técnica para Catálogo Web (System Prompt Universal Adaptativo JSON)
  if (action === "clean-catalog-description") {
    const cleanTitleText = (rawStr) => String(rawStr || "")
      .replace(/([a-záéíóúñ0-9])(Almac[eé]n\s+local|Sin\s+cargos|Entrega\s+m[aá]s|Env[ií]o\s+gratis|Local\s+warehouse|Fastest\s+delivery|Free\s+shipping)/gi, "$1 $2")
      .replace(/sin\s+cargos?\s+por\s+importaci[oó]n|no\s+import\s+charges?|almac[eé]n\s+local|local\s+warehouse|entrega\s+m[aá]s\s+r[aá]pida\s*:?\s*\d*\s*d[ií]as?\s*h[aá]biles?|fastest\s+delivery\s*:?\s*\d*\s*business\s*days?|env[ií]o\s+(?:gratis|r[aá]pido)|free\s+shipping|oferta\s+rel[aá]mpago|m[aá]s\s+vendido|tienda\s+oficial\s+de\s+[^\s|•,]+/gi, " ")
      .replace(/\s*[-|–—]\s*(AliExpress|Temu|Amazon(\.[a-z.]+)?|eBay|SHEIN).*$/i, "")
      .replace(/\s{2,}/g, " ")
      .replace(/^[\s\-–—:|•,.;/]+|[\s\-–—:|•,.;/]+$/g, "")
      .trim();

    const cleanInputTitle = cleanTitleText(title) || title.trim();
    const cleanScrapedTitle = cleanTitleText(scrapedTitleInput || (optionalProductName ? rawInputTitle : ""));

    const extractBrandDeterministic = () => {
      const genericBrandRe = /^(?:temu|aliexpress|amazon|ebay|shein|wish|shop\d+|store\d+|seller\d*|gen[eé]ric[oa]?|generic|sin\s+marca|unbranded|oem|odm|no\s+brand|ningun[oa]?|velsa)$/i;
      const uiSuffixRe = /(?:\s+(?:seguir|follow|ver\s+tienda|visit\s+store|official\s+store|tienda\s+oficial|store|shop|mall))+$/i;
      const sanitizeCand = (val) => {
        let s = String(val || "").replace(/^(?:tienda\s+oficial\s+de|official\s+store\s+(?:of|by)|visita\s+la\s+tienda\s+de|marca\s*:|brand(?:\s+name)?\s*:|fabricante\s*:)\s*/i, "").trim();
        s = s.replace(uiSuffixRe, "").trim();
        if (!s || s.length < 2 || s.length > 40 || genericBrandRe.test(s) || /^\d+$/.test(s)) return "";
        return s;
      };

      const explicitCand = sanitizeCand(brand);
      if (explicitCand) return explicitCand;

      const officialMatch = `${title}\n${cleanScrapedTitle}\n${description}`.match(/(?:tienda\s+oficial\s+de|official\s+store\s+(?:of|by)|visita\s+la\s+tienda\s+de)\s+([A-Za-z0-9À-ÿ&+\-._]{2,30})/i);
      if (officialMatch) {
        const cleanOfficial = sanitizeCand(officialMatch[1]);
        if (cleanOfficial) return cleanOfficial;
      }

      const descBrandMatch = String(description || "").match(/(?:^|\n)\s*(?:[•\-\*▸✓✔]\s*)?(?:marca|brand(?:\s+name)?|fabricante)\s*:\s*([^\n,|•]{2,40})/i);
      if (descBrandMatch) {
        const cleanDescBrand = sanitizeCand(descBrandMatch[1]);
        if (cleanDescBrand) return cleanDescBrand;
      }

      // Eliminar frases de compatibilidad (ej. "para Nintendo Switch") antes de detectar marcas en el título
      const titleNoCompat = cleanInputTitle.replace(
        /\b(?:compatible\s+(?:con|with)|diseñad[oa]\s+para|designed\s+for|soporte\s+para|funda\s+para|estuche\s+para|para|for)\s+(?:nintendo\s+switch|switch|xbox(?:\s+(?:one|series\s*[xs]|360))?|playstation(?:\s*[345])?|ps[345]|iphone(?:\s*\d+)?|ipad|samsung\s+galaxy|android|ios|pc|laptop|mac(?:book)?|steam\s+deck|rog\s+ally|tel[eé]fono|celular|m[oó]vil|tv|tablet)(?:\s*(?:,|\/|y|and|&)\s*(?:nintendo\s+switch|switch|xbox(?:\s+(?:one|series\s*[xs]|360))?|playstation(?:\s*[345])?|ps[345]|iphone(?:\s*\d+)?|ipad|samsung\s+galaxy|android|ios|pc|laptop|mac(?:book)?|steam\s+deck|rog\s+ally|tel[eé]fono|celular|m[oó]vil|tv|tablet))*/gi,
        " "
      );

      const upperMatches = titleNoCompat.match(/\b([A-Z]{3,16})\b/g) || [];
      const stopUpper = new Set([
        "IPL", "LED", "USB", "RGB", "LCD", "HD", "FHD", "UHD", "QHD", "OLED", "AMOLED", "IPS",
        "PRO", "MAX", "MINI", "PLUS", "ULTRA", "LITE", "AIR", "NEO", "EVO", "WIFI", "GPS",
        "SSD", "HDD", "NVME", "RAM", "CPU", "GPU", "NEW", "HOT", "DIY", "USA", "NIO", "USD",
        "PCS", "SET", "KIT", "GAN", "ANC", "ENC", "TWS", "DPI", "FPS", "RPM", "MAH", "HDR",
        "NFC", "OTG", "HDMI", "VGA", "DVI", "AUX", "RCA", "XLR", "PWM", "TMR", "HALL", "ABS",
        "PVC", "TPU", "XXL", "XXXL", "OEM", "ODM", "SBC", "AAC", "LDAC", "APTX", "APP", "IOS",
        "MAC", "WIN", "PS4", "PS5", "XBOX", "SWITCH", "BT5", "USB3"
      ]);
      for (const uTok of upperMatches) {
        if (!stopUpper.has(uTok) && !genericBrandRe.test(uTok)) return uTok;
      }

      const knownBrandsRe = /\b(GameSir|BEITONG|8BitDo|Gulikit|Flydigi|Machenike|EasySMX|Thunderobot|Sony|Nintendo|Xbox|Microsoft|Logitech|Razer|SteelSeries|HyperX|Corsair|Redragon|Keychron|Aula|Ajazz|Akko|Attack\s+Shark|VGN|Mchose|Anker|Soundcore|UGREEN|Baseus|Essager|Toocki|Kuulaa|Rocoren|Belkin|Mophie|Sharge|Aukey|TP-Link|Mercusys|Tenda|Netgear|ASUS|MSI|Acer|Lenovo|Dell|HP|LG|Samsung|Xiaomi|Redmi|POCO|Realme|OnePlus|Huawei|Honor|Apple|Beats|JBL|Bose|Sennheiser|Audio-Technica|Marshall|Edifier|Moondrop|Truthear|KZ|QCY|Haylou|SoundPEATS|EarFun|Tozo|1MORE|Shokz|Jabra|DJI|Insta360|GoPro|Elgato|Rode|Fifine|Maono|Amazfit|Garmin|Fitbit|LEFINEE|Ulike|Braun|Philips|Panasonic|Wahl|Kemei|VGR|Enchen|Dyson|Dreame|Roborock|Eufy|Tapo|Ezviz|Kasa|SanDisk|Kingston|Crucial|WD|Seagate|Lexar|Sabrent|Orico|Hagibis|Vention|DeWalt|Makita|Bosch|Milwaukee|Ingco|Total|Stanley|Dremel|Nitecore|Fenix|Olight)\b/i;
      const knownMatch = titleNoCompat.match(knownBrandsRe);
      if (knownMatch) return knownMatch[1];
      return "";
    };

    const fallbackBrand = extractBrandDeterministic();
    const fallbackSuggestedTitle = (() => {
      if (optionalProductName) {
        return cleanInputTitle.slice(0, 110);
      }
      let base = cleanInputTitle.slice(0, 90).trim();
      if (fallbackBrand && !new RegExp(`\\b${fallbackBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(base)) {
        base = `${base} ${fallbackBrand}`.trim();
      }
      return base.slice(0, 110);
    })();

    const cleanTagString = (rawTag) => String(rawTag || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 32);

    const normalizeAdaptiveTags = (rawTags, ctx = {}) => {
      const out = [];
      const seen = new Set();
      const pushTag = (cand) => {
        const clean = cleanTagString(cand);
        if (!clean || clean.length < 2) return;
        const words = clean.split(/\s+/).filter(Boolean);
        if (words.length === 0 || words.length > 4) return;
        if (seen.has(clean)) return;
        seen.add(clean);
        out.push(clean);
      };

      for (const t of Array.isArray(rawTags) ? rawTags : []) {
        pushTag(t);
        if (out.length >= 10) break;
      }

      if (out.length < 6) {
        const stop = new Set(["para", "con", "por", "las", "los", "una", "uno", "del", "que", "nuevo", "nueva", "original", "oferta", "regalo", "alta", "calidad", "the", "and", "for", "with"]);
        const baseWords = cleanTagString(`${ctx.title || ""} ${ctx.category || ""}`)
          .split(/\s+/)
          .filter(w => w.length >= 3 && !stop.has(w));
        if (ctx.brand) pushTag(ctx.brand);
        if (baseWords.length >= 2) pushTag(`${baseWords[0]} ${baseWords[1]}`);
        if (baseWords.length >= 3) pushTag(`${baseWords[0]} ${baseWords[2]}`);
        for (const ext of Array.isArray(ctx.extrasList) ? ctx.extrasList : []) {
          pushTag(ext);
          if (out.length >= 10) break;
        }
        const heuristicTags = buildFallbackSeoTags(ctx.title || "", ctx.description || "", ctx.category || "", ctx.brand || "");
        for (const ht of heuristicTags) {
          pushTag(ht);
          if (out.length >= 10) break;
        }
        for (const w of baseWords) {
          pushTag(w);
          if (out.length >= 10) break;
        }
        for (const genericTag of ["producto nuevo", "catalogo wired club", "tienda fisica", "garantia nicaragua", "compra segura", "envios nicaragua"]) {
          if (out.length >= 6) break;
          pushTag(genericTag);
        }
      }

      return out.slice(0, 10);
    };

    // Helpers de paquete delegados a implementaciones exportadas del módulo (deduplicación exacta/parcial/semántica)

    const cleanRawLines = (description || "")
      .split(/\r?\n/)
      .map(l => l.replace(/^[•\-\*▸✓✔]\s*/, "").trim())
      .filter(l => {
        if (l.length < 5 || isIrrelevantSpecLine(l)) return false;
        if (/(sin\s+cargos?\s+por\s+importaci[oó]n|almac[eé]n\s+local|env[ií]o\s+gratis|free\s+shipping|cupon|oferta\s+rel[aá]mpago|whatsapp|inbox)/i.test(l)) return false;
        if (!l.includes(":") && extrasList.some(ext => areAccessoriesEquivalent(ext, l))) return false;
        return true;
      })
      .slice(0, 12);

    const fallbackBullets = cleanRawLines.length > 0
      ? cleanRawLines.map(l => (l.includes(":") ? `• ${l}` : `• Especificación: ${l}`)).join("\n")
      : `• Estado: Artículo original verificado físicamente en tienda\n• Garantía: Cobertura oficial MeltyDeays por 30 días`;

    const fallbackIntro = extrasList.length > 0
      ? `✨ ${fallbackSuggestedTitle}${variant ? ` (${variant})` : ""}. Incluye ${extrasList.join(", ")} sin costo adicional.`
      : `✨ ${fallbackSuggestedTitle}${variant ? ` (${variant})` : ""} verificado para miembros The Wired Club.`;
    const fallbackBaseDesc = `${fallbackIntro}\n**Especificaciones principales**\n${fallbackBullets}`;
    const fallbackDesc = ensurePackageSectionAndExtras(fallbackBaseDesc, fallbackSuggestedTitle, `${title} ${description}`, extrasList);
    const fallbackTags = normalizeAdaptiveTags([], {
      title: fallbackSuggestedTitle,
      description,
      category,
      brand: fallbackBrand,
      extrasList
    });

    if (GROQ_KEYS.length === 0 && OPENROUTER_KEYS.length === 0 && !OMNIROUTE_KEY) {
      return res.status(200).json({
        titulo_limpio: fallbackSuggestedTitle,
        descripcion: fallbackDesc,
        etiquetas: fallbackTags,
        catalogDescription: fallbackDesc,
        suggestedTitle: fallbackSuggestedTitle,
        cleanedDescription: fallbackDesc,
        seoTags: fallbackTags,
        tags: fallbackTags,
        detectedBrand: fallbackBrand,
        researchUsed: false
      });
    }

    const researchTarget = buildProductResearchQuery(cleanInputTitle || title, fallbackBrand, variant);
    const researchNotes = researchTarget.query ? await researchProductSpecs(researchTarget) : "";
    const exactLabel = researchTarget.brand
      ? `${researchTarget.brand}${researchTarget.exactModel ? ` ${researchTarget.exactModel}` : ""}`.trim()
      : "";

    const zeroHallucinationPolicy = optionalProductName
      ? `- NOMBRE PRINCIPAL PROPORCIONADO POR EL ADMINISTRADOR: "${optionalProductName}". Úsalo como producto/modelo principal en \`titulo_limpio\` y en la ficha. No lo sustituyas por otro modelo.`
      : `- CERO ALUCINACIONES DE MODELO (CRÍTICO): El campo opcional de nombre de producto viene VACÍO. Tienes ESTRICTAMENTE PROHIBIDO inventar, adivinar o completar códigos de modelo, versiones, ediciones o marcas que NO aparezcan literalmente en Título crudo, Marca, Variante, Descripción raspada, \`extras_lista\` o Investigación verificada del modelo exacto.`;

    const researchGuidance = researchNotes
      ? `- NOTAS TÉCNICAS INVESTIGADAS PARA "${exactLabel}": Integra únicamente los datos verificados que correspondan estrictamente a "${exactLabel}" (prohibido mezclar características de modelos hermanos u otras variantes).`
      : `- SIN INVESTIGACIÓN EXTERNA CONFIRMADA: Utiliza exclusivamente los datos presentes en Título crudo, Descripción raspada, Variante y \`extras_lista\`.`;

    const cleanSystemPrompt = `Eres un especialista senior en e-commerce y copywriting para Latinoamérica, experto en redactar fichas de productos de CUALQUIER categoría (electrónica, gaming, hogar, herramientas, movilidad, juguetes, belleza, accesorios, etc.).

Tu misión es transformar el Título crudo, la Descripción raspada (sin importar lo desordenada o mal traducida que esté) y la lista de accesorios/notas extra del administrador (\`extras_lista\`, donde cada elemento representa un accesorio o beneficio adicional incluido) en una ficha comercial impecable, clara, visual y lista para vender.

Responde ÚNICAMENTE con un objeto JSON válido con esta estructura exacta (sin bloques markdown \`\`\`json ni texto fuera del JSON):
{
  "titulo_limpio": "...",
  "descripcion": "...",
  "etiquetas": ["...", "..."]
}

REGLAS UNIVERSALES POR CAMPO:

### 1. REGLAS PARA \`titulo_limpio\` (Fórmula rápida y universal):
- Elimina todo el spam SEO, palabras repetidas, adjetivos de relleno ("nuevo", "original", "alta calidad", "oferta", "para regalo") y listas largas de compatibilidad.
- Elimina badges de tienda/envío ("Sin cargos por importación", "Almacén local", "Entrega más rápida", "Envío gratis", "| Temu", "- AliExpress").
- Aplica estrictamente esta fórmula corta y comercial:
  **[Tipo de Producto] + [Marca] + [Modelo / Variante principal]**
- Ejemplos adaptados a distintas categorías:
  * "Nuevo controlador inalámbrico Beitong KP20 Bluetooth 2.4G..." -> **"Mando Inalámbrico Beitong KP20"**
  * "Taladro percutor inalámbrico Deko 20V con 2 baterías..." -> **"Taladro Percutor Deko 20V"**
  * "Coche eléctrico montable para niños 12V control remoto..." -> **"Carro Eléctrico Montable 12V"**
  * Si no hay marca visible, usa: **[Tipo de Producto] + [Característica clave o Modelo]**.

### 2. REGLAS PARA \`descripcion\` (Adaptativa, Visual con Emojis y Cero Tecnicismos Confusos):
- **A. Gancho Inicial (Máx. 2 líneas):**
  * Abre con 1 emoji llamativo (ej. ✨, 🚀 o 🔥) seguido de una frase directa enfocada en **el beneficio principal y quién lo va a disfrutar o aprovechar**. No repitas especificaciones aquí.
  * **Prioridad de \`extras_lista\`:** Si \`extras_lista\` contiene elementos (ej. \`["base de carga", "carcasa", "dongle"]\`), menciónalos de forma natural y sin repetir accesorios equivalentes como un valor agregado incluido por el mismo precio (ej. *"Incluye base de carga, carcasa protectora y dongle receptor sin costo adicional"*).
- **B. Limpieza y Corrección de Traducciones (Adaptable a cualquier rubro):**
  * Elimina relleno SEO y corrige traducciones literales del inglés/chino al español natural de Latinoamérica.
  * Ejemplos de referencia: "tapas de llaves" -> **Keycaps**, "intercambio en caliente" -> **Switches hot-swappable**, "botón giratorio" -> **Perilla multifunción**, "orejeras" -> **Almohadillas**, "sin conductor" -> **Plug and play (sin drivers)**, "sin escobillas" -> **Motor Brushless (sin escobillas)**, "grado alimenticio" -> **Material libre de BPA / grado alimenticio**.
- **C. Traducción Universal de Tecnicismos a Beneficios Reales (Regla de Oro):**
  * Sin importar la categoría del producto, el comprador promedio no entiende siglas ni términos técnicos. Cada vez que detectes un tecnicismo o especificación avanzada, **conserva el término correcto y añade inmediatamente entre paréntesis su utilidad práctica en palabras simples** (máx. 8-10 palabras).
  * Ejemplos transversales:
    - Gaming/PC: \`Hot-swappable (cambia los switches fácilmente sin soldar)\`, \`NKRO (registra todas las teclas al mismo tiempo sin bloqueos)\`, \`Hall Effect (sensores magnéticos precisos que evitan desgaste/drift)\`.
    - Energía/Carga: \`Tecnología GaN (carga más rápida y fría en tamaño compacto)\`, \`Batería 12V (mayor fuerza y autonomía de uso continuo)\`.
    - Herramientas/Hogar: \`Motor Brushless (mayor potencia, menos ruido y más vida útil)\`, \`Certificación IP67 (resistente al polvo y sumergible en agua)\`, \`Acero inoxidable 304 (alta resistencia a la corrosión y fácil limpieza)\`.
- **D. Agrupación Dinámica y Emoji Contextual por Especificación (Obligatorio):**
  * Adapta los 2 o 3 subgrupos en negrita según lo que sea el producto (ej. para electrónica: **Rendimiento**, **Diseño**, **Conectividad**; para un juguete/vehículo: **Potencia y Batería**, **Seguridad y Diseño**, **Funciones Extra**; para hogar/herramientas: **Potencia y Uso**, **Materiales y Medidas**).
  * **FORMATO CONSISTENTE PARA EL PARSEADOR (OBLIGATORIO):** Emite cada encabezado de subgrupo en su PROPIA línea aislado y envuelto exactamente en negrita sin valor a la derecha, así: \`**Nombre del Subgrupo**\` (por ejemplo: \`**Rendimiento y Experiencia**\`, \`**Diseño y Construcción**\`, \`**Conectividad y Compatibilidad**\`, \`**Potencia y Batería**\`, \`**Materiales y Medidas**\`). Nunca escribas datos después de \`:\` en la línea del encabezado.
  * **Un emoji por cada viñeta:** Cada línea de especificación debajo del subgrupo debe iniciar con **1 solo emoji que represente exactamente el dato de esa línea** para entenderlo de un vistazo, seguido de la etiqueta en negrita.
  * Formato exacto: \`[Emoji] **Etiqueta:** Dato preciso + explicación práctica si es técnico\`
  * Selecciona siempre el emoji más intuitivo según el dato:
    - ⚡ / 🔋 Batería, voltaje, potencia, carga o velocidad
    - 🎮 / ⌨️ / 🛠️ Controles, modos de uso o funciones principales
    - 🌈 / 💡 / 🖥️ Iluminación, pantalla o indicadores
    - 🔌 / 📡 Cables, Bluetooth, Wi-Fi, puertos o alcance
    - 📏 / ⚖️ / 🧱 Dimensiones, peso, capacidad o materiales
    - 🛡️ / 💧 / 🔒 Seguridad, certificaciones o resistencia
- **E. Sinceridad y Variantes:**
  * Si el texto menciona opciones distintas (colores, tallas, capacidades, tipos de switch), aclara \`(según variante)\`.
  * Diferencia estrictamente entre luces **Multicolor / Rainbow** y **RGB** según el texto.
- **F. Sección Final "📦 Contenido del paquete:" (Integración sin duplicados de \`extras_lista\`):**
  * Emite el encabezado exactamente en su propia línea como \`📦 **Contenido del paquete:**\`.
  * Incluye primero el producto principal y luego fusiona lo que mencione el texto crudo con \`extras_lista\` **en una lista única sin repeticiones ni sinónimos duplicados**. Si un accesorio de \`extras_lista\` (ej. \`"dongle"\` o \`"grips de agarre"\`) ya está cubierto por un ítem del texto crudo (ej. \`"Dongle receptor 2.4 GHz"\` o \`"Grips de agarre"\`), emite **UNA SOLA viñeta** usando la descripción más clara y completa; si es un accesorio nuevo no mencionado en el texto crudo, agrégalo como una viñeta individual limpia, capitalizada, sin puntos finales innecesarios y con su propio emoji acorde (por ejemplo: \`🔌 Base de carga\`, \`🛡️ Carcasa protectora\`, \`📡 Dongle receptor 2.4 GHz\`).
  * Si hay conflicto entre el texto crudo y \`extras_lista\`, \`extras_lista\` tiene prioridad absoluta.
  * Si ni el texto original ni \`extras_lista\` mencionan qué incluye la caja, añade al final esta alerta exacta para revisión rápida:
    \`⚠️ Revisar en imágenes: [Confirmar accesorios incluidos en la caja]\`
- **G. Cero Alucinaciones y Exclusión de Ruido:**
  * Nunca inventes medidas, pesos, capacidades, voltajes ni accesorios que no estén respaldados por el texto recibido o por \`extras_lista\`. Si un dato no aparece, simplemente omítelo.
  * PROHIBIDO incluir: "Origen", "País de origen", "Lugar de origen", "Procedencia", "Guangdong", "China", "ID del artículo", "Item ID", "Químico de alta preocupación", precios, monedas ($/C$/USD/NIO), teléfonos, WhatsApp, enlaces o reseñas.
${zeroHallucinationPolicy}
${researchGuidance}

### 3. REGLAS PARA \`etiquetas\` (Tags SEO y Buscador Interno):
- Genera entre **6 y 10 etiquetas** cortas, en minúsculas y sin caracteres especiales, adaptadas a la categoría del producto (incluyendo también términos clave de los accesorios en \`extras_lista\` si aportan valor de búsqueda).
- Incluye: tipo de producto, categoría general, marca, modelo, uso principal y sinónimos comunes en Latinoamérica.`;

    const userContext = [
      `titulo: ${cleanInputTitle || title}`,
      optionalProductName ? `productName (nombre real proporcionado): ${optionalProductName}` : "productName: (vacío — prohibido inventar modelo)",
      cleanScrapedTitle && cleanScrapedTitle !== cleanInputTitle ? `titulo_raspado_referencia: ${cleanScrapedTitle}` : "",
      category ? `categoría: ${category}` : "",
      brand ? `marca_detectada: ${brand}` : "",
      variant ? `variante: ${variant}` : "",
      `extras_lista: ${JSON.stringify(extrasList)}`,
      `descripcion_cruda:\n${description || cleanInputTitle || title}`,
      researchNotes ? `Información técnica verificada en la web (solo usar datos del modelo exacto ${exactLabel}):\n${researchNotes}` : ""
    ].filter(Boolean).join("\n");

    const aiRes = await callAiCascade({
      temperature: 0.2,
      maxTokens: 1600,
      expectJson: true,
      messages: [
        { role: "system", content: cleanSystemPrompt },
        { role: "user", content: userContext }
      ]
    });

    const parsedAiDesc = aiRes?.parsed
      ? String(aiRes.parsed.descripcion || aiRes.parsed.catalogDescription || aiRes.parsed.cleanedDescription || "").trim()
      : "";
    const parsedAiTitle = aiRes?.parsed
      ? String(aiRes.parsed.titulo_limpio || aiRes.parsed.suggestedTitle || "").trim()
      : "";
    const parsedAiTags = aiRes?.parsed
      ? (aiRes.parsed.etiquetas || aiRes.parsed.seoTags || aiRes.parsed.tags || [])
      : [];

    if (aiRes?.parsed && parsedAiDesc.length > 20) {
      const sourceTextLower = `${brand} ${title} ${cleanScrapedTitle} ${description} ${extrasList.join(" ")}`.toLowerCase();
      const rawAiBrand = String(aiRes.parsed.detectedBrand || "").trim();
      const aiBrandInSource = rawAiBrand.length >= 2 && sourceTextLower.includes(rawAiBrand.toLowerCase());
      const aiBrand = aiBrandInSource ? rawAiBrand : fallbackBrand;
      const safeBrand = /^(?:temu|aliexpress|amazon|ebay|shein|shop\d+|store\d+)$/i.test(aiBrand) ? fallbackBrand : aiBrand;
      let aiTitle = (parsedAiTitle || fallbackSuggestedTitle).slice(0, 120);
      if (!aiBrandInSource && rawAiBrand.length >= 3 && !/^(?:temu|aliexpress|amazon|ebay|shein)$/i.test(rawAiBrand)) {
        const escapedHallu = rawAiBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        aiTitle = aiTitle.replace(new RegExp(`\\b${escapedHallu}\\b`, "gi"), "").replace(/\s{2,}/g, " ").trim();
      }
      if (!optionalProductName && fallbackBrand && !new RegExp(`\\b${fallbackBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(aiTitle)) {
        aiTitle = `${aiTitle} ${fallbackBrand}`.trim().slice(0, 120);
      }
      const cleanedCatalogDesc = ensurePackageSectionAndExtras(
        parsedAiDesc,
        aiTitle || fallbackSuggestedTitle,
        `${title} ${description}`,
        extrasList
      ) || fallbackDesc;
      const finalTags = normalizeAdaptiveTags(parsedAiTags, {
        title: aiTitle || fallbackSuggestedTitle,
        description: `${description} ${cleanedCatalogDesc}`,
        category,
        brand: safeBrand,
        extrasList
      });
      const finalTitle = aiTitle || fallbackSuggestedTitle;

      return res.status(200).json({
        titulo_limpio: finalTitle,
        descripcion: cleanedCatalogDesc,
        etiquetas: finalTags,
        catalogDescription: cleanedCatalogDesc,
        cleanedDescription: cleanedCatalogDesc,
        suggestedTitle: finalTitle,
        seoTags: finalTags,
        tags: finalTags,
        detectedBrand: safeBrand,
        aiProvider: aiRes.provider,
        aiModel: aiRes.model,
        researchUsed: Boolean(researchNotes)
      });
    }

    return res.status(200).json({
      titulo_limpio: fallbackSuggestedTitle,
      descripcion: fallbackDesc,
      etiquetas: fallbackTags,
      catalogDescription: fallbackDesc,
      cleanedDescription: fallbackDesc,
      suggestedTitle: fallbackSuggestedTitle,
      seoTags: fallbackTags,
      tags: fallbackTags,
      detectedBrand: fallbackBrand,
      researchUsed: Boolean(researchNotes)
    });
  }

  // MODO 3: Combinación de descripciones para Combos
  if (action === "combine-combo-descriptions") {
    const comboContextText = description && description.trim()
      ? description
      : comboItems.map((it, idx) => `PRODUCTO #${idx + 1}: ${it?.title || `Artículo ${idx + 1}`}${it?.brand ? ` (Marca: ${it.brand})` : ""}${it?.variant ? ` [${it.variant}]` : ""}\nDESCRIPCIÓN: ${it?.description || "Sin descripción"}`).join("\n\n");

    const fallbackTitles = comboItems.map(it => it?.title).filter(Boolean);
    const fallbackComboTitle = title.trim() || (fallbackTitles.length >= 2 ? `Combo ${fallbackTitles.slice(0, 2).join(" + ")}`.slice(0, 95) : "Combo Especial The Wired Club");
    const fallbackCombined = `Este paquete especial incluye ${fallbackTitles.length >= 2 ? fallbackTitles.join(" + ") : "productos seleccionados por su calidad y compatibilidad"}.
• Versatilidad: Conjunto optimizado para ofrecer el mejor rendimiento.
• Valor: Ahorro exclusivo al adquirir el combo completo.
• Respaldo: Cada artículo cuenta con su propia garantía MeltyDeays.`;

    if (GROQ_KEYS.length === 0 && OPENROUTER_KEYS.length === 0 && !OMNIROUTE_KEY) {
      return res.status(200).json({ combinedDescription: deduplicateDescriptionBullets(fallbackCombined), suggestedComboTitle: fallbackComboTitle });
    }

    const combineSystemPrompt = `Eres el redactor técnico y experto en ventas de "MeltyDeays · The Wired Club". 
Tu tarea es crear una descripción ÚNICA Y SINTETIZADA para un COMBO DE PRODUCTOS (paquete especial).

REGLAS CRÍTICAS DE REDACCIÓN:
1. SINTETIZA, NO LISTES: No te limites a decir "Producto 1: X, Producto 2: Y". Debes fusionar las ventajas de todos los productos en una sola narrativa coherente.
2. INTRODUCCIÓN MAESTRA: Comienza con una frase potente que explique el valor del conjunto completo.
3. LISTA DE BENEFICIOS FUSIONADOS: Crea una lista de viñetas (bullets) que combine las especificaciones más importantes de TODOS los artículos.
4. EMOJIS SEMÁNTICOS: Usa emojis que representen fielmente cada característica (⚡, 🛡️, 🧵, 📏, etc.).
5. CERO SPAM DE TIENDAS: PROHIBIDO incluir texto de envíos, cargos por importación, almacén local, precios, cupones o promociones de Temu/AliExpress.
6. MANTÉN EL FORMATO: Responde ÚNICAMENTE el texto final (Intro + Viñetas) sin saludos.
7. CANTIDAD DE DETALLES: Extrae 6-8 puntos clave cubriendo lo mejor de cada producto de forma técnica y veraz, sin inventar cifras falsas.`;

    const aiRes = await callAiCascade({
      temperature: 0.45,
      maxTokens: 900,
      messages: [
        { role: "system", content: combineSystemPrompt },
        { role: "user", content: `Título del Combo: ${fallbackComboTitle}\n\nDetalles de los productos integrantes:\n${comboContextText}` }
      ]
    });
    if (aiRes?.content && aiRes.content.length > 50) {
      return res.status(200).json({
        combinedDescription: deduplicateDescriptionBullets(aiRes.content),
        suggestedComboTitle: fallbackComboTitle,
        aiProvider: aiRes.provider,
        aiModel: aiRes.model
      });
    }

    return res.status(200).json({ combinedDescription: deduplicateDescriptionBullets(fallbackCombined), suggestedComboTitle: fallbackComboTitle });
  }

  // MODO 2: Ficha comercial persuasiva y estética para publicar en Marketplace (Web -> Facebook)
  function getContextualEmojiForFeature(text) {
    const t = text.toLowerCase();
    if (/viento|soplador|turbo|flujo|aspirador|aire|enfriad|disipad|ventilad|fan/.test(t)) return "🌪️";
    if (/dpi|sensor|polling|anti-ghosting|precisi[oó]n|e-?sports/.test(t)) return "🎯";
    if (/teclado|teclas|switch|mec[aá]nic|membrana/.test(t)) return "⌨️";
    if (/compacto|tama[ñn]o|medidas|dimensi|ultraport[aá]til|\bcm\b|\bmm\b/.test(t)) return "📐";
    if (/rgb|chroma|arco[ií]ris/.test(t)) return "🌈";
    if (/motor|brushless|rpm|potencia|velocidad|fuerza|watts/.test(t)) return "⚡";
    if (/bater[ií]a|mah|recargable|autonom[ií]a|carga|duraci[oó]n/.test(t)) return "🔋";
    if (/boquilla|magn[eé]tica|filtro|lavable|dep[oó]sito|accesorio|cepillo/.test(t)) return "🧲";
    if (/inal[aá]mbrico|bluetooth|wifi|conexi[oó]n|type-c|usb|puerto|cable/.test(t)) return "🔌";
    if (/laptop|pc|computador|consola|celular|auto|compatible|mantenimiento/.test(t)) return "💻";
    if (/linterna|luz|led|ilumina|alumbra/.test(t)) return "💡";
    if (/silencio|silencioso|ruido|db|sonido/.test(t)) return "🔇";
    if (/ergon[oó]mico|agarre|diseño|aluminio|port[aá]til|bolsillo|peso/.test(t)) return "🖐️";
    if (/2 en 1|multifunci[oó]n|funci[oó]n/.test(t)) return "🔄";
    if (/garant|segur|protecci[oó]n|resistente/.test(t)) return "🛡️";
    if (/caja|nuevo|sellado|original|accesorios/.test(t)) return "📦";
    return "⚡";
  }

  function buildFallbackMarketplaceCopy(prodTitle, prodDesc) {
    const cleanLines = (prodDesc || "")
      .split("\n")
      .map(l => l.trim())
      .filter(l => {
        if (!l) return false;
        const low = l.toLowerCase();
        if (low.includes("precio") || low.includes("$") || low.includes("c$") || low.includes("nio")) return false;
        if (low.includes("whatsapp") || low.includes("contacto:") || low.includes("5843") || low.includes("teléfono") || low.includes("pedidos")) return false;
        if (low.includes("entrega gratis") || low.includes("cargotrans") || low.includes("envíos a todo") || low.includes("entregas personales") || low.includes("puntos céntricos")) return false;
        if (low.includes("30 días de garantía") || low.includes("garantía:") || low.includes("garantía directa") || low.includes("garantía & respaldo") || low.includes("cobertura oficial")) return false;
        if (low.includes("características principales") || low.includes("lo que incluye y") || low.includes("the wired club")) return false;
        if (low.includes("especificaciones técnicas") || low.includes("especificaciones:") || low.includes("¿qué incluye") || low.includes("contenido del paquete") || low.includes("paquete incluye")) return false;
        if (/^(¡?olvídate|¡?dile adiós|¡?despídete|bienvenido|disfruta de|excelente para)/i.test(low)) return false;
        if (/manual de usuario|manual de fábrica|manual del usuario/i.test(low)) return false;
        return true;
      });

    // Limpiar relleno comercial, prefijos inflados y buzzwords
    const cleaned = [];
    for (const line of cleanLines) {
      let clean = line
        .replace(/^[•\-\*]\s*(?:🚀\s*)?/g, "")
        .replace(/¡(?:[dD]ile adiós|[oO]lvídate|[dD]espídete|adiós)[^!]+!\s*/gi, "")
        .replace(/\bVelocidad de Transferencia\s+Blazing Fast\b/gi, "Alta Velocidad")
        .replace(/\bBlazing Fast\b/gi, "Alta Velocidad")
        .replace(/\bExpansión Masiva de\s*/gi, "")
        .trim();
      if (clean.length < 5) continue;
      clean = clean.replace(/¡([^!]+)!/g, "$1");
      if (clean.length > 95) {
        clean = clean.slice(0, 92).replace(/[,;.\s]+$/, "") + "...";
      }
      cleaned.push(clean);
    }

    // Limitar estrictamente a máximo 4-5 viñetas directas
    const topLines = cleaned.slice(0, 5);
    const featureBullets = topLines.length > 0
      ? topLines.map(line => {
          const hasInitialEmoji = /^(\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/.test(line);
          if (hasInitialEmoji) return `• ${line}`;
          const emoji = getContextualEmojiForFeature(line);
          return `• ${emoji} ${line}`;
        }).join("\n")
      : `• 🕹️ Condición: Artículo original verificado y garantizado físicamente\n• ⚡ Rendimiento: Alto desempeño y compatibilidad garantizada\n• 📦 Entrega: Disponible para retiro o entrega inmediata`;

    return deduplicateDescriptionBullets(`✨ ${prodTitle}

⚡ CARACTERÍSTICAS PRINCIPALES:
${featureBullets}

🛡️ GARANTÍA & RESPALDO:
• Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
• Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
• Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

📲 PEDIDOS Y ATENCIÓN DIRECTA:
• WhatsApp / Teléfono: 5843-8412
• 📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses`);
  }

  function normalizeTagKey(tag) {
    return String(tag || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeSeoTag(tag) {
    return String(tag || "")
      .toLowerCase()
      .replace(/[#,\n\r\t]+/g, " ")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 30);
  }

  function sanitizeSeoTags(rawTags, prodInfo = {}, maxTags = 20) {
    const titleOnlyNorm = normalizeTagKey(`${prodInfo.title || ""} ${prodInfo.category || ""} ${prodInfo.brand || ""}`);
    const out = [];
    const seen = new Set();
    const isAccessoryForDevice = /\b(?:para|soporte|base|cooler|cargador|cable|adaptador|funda|estuche|hub|multipuerto)\s+(?:laptop|notebook|pc|computadora|monitor)\b/i.test(titleOnlyNorm);
    const hasGamingContext = /\b(?:gamer|gaming|rgb|fps|teclado|mouse|raton|mousepad|alfombrilla|mando|gamepad|joystick|auricular|audifono|headset|consola|switch|xbox|playstation)\b/i.test(titleOnlyNorm);

    for (const raw of Array.isArray(rawTags) ? rawTags : []) {
      const clean = normalizeSeoTag(raw);
      if (clean.length < 2) continue;
      if (clean.split(/\s+/).length > 4) continue;
      const key = normalizeTagKey(clean);
      if (!key || key.length < 2 || seen.has(key)) continue;

      if (/\b(?:hub|multipuerto|divisor)\b/i.test(key) && !/\b(?:hub|dock|multipuerto|divisor)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:power\s*bank|powerbank|bateria\s*externa)\b/i.test(key) && !/\b(?:power\s*bank|powerbank|bateria\s*externa|cargador\s*portatil)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:gamer|gaming|setup|perifericos)\b/i.test(key) && !hasGamingContext) continue;
      if (/\b(?:mando|gamepad|joystick)\b/i.test(key) && !/\b(?:mando|gamepad|joystick|control)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:auricular|audifono|headset|earphone|headphone|earbud)\b/i.test(key) && !/\b(?:auricular|audifono|headset|earphone|headphone|earbud|airpod)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:teclado|keyboard)\b/i.test(key) && !/\b(?:teclado|keyboard)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:mousepad|alfombrilla|tapete)\b/i.test(key) && !/\b(?:mousepad|alfombrilla|tapete)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:mouse|raton)\b/i.test(key) && !/\b(?:mouse|raton)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:smartwatch|reloj)\b/i.test(key) && !/\b(?:smartwatch|reloj)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:parlante|bocina|altavoz)\b/i.test(key) && !/\b(?:parlante|bocina|speaker|altavoz)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:router|repetidor|extensor)\b/i.test(key) && !/\b(?:router|repetidor|extensor|wifi)\b/i.test(titleOnlyNorm)) continue;
      if (/\b(?:soplador|jet\s*fan|aire\s*comprimido|aspiradora)\b/i.test(key) && !/\b(?:soplador|jet\s*fan|turbina|aspiradora|duster)\b/i.test(titleOnlyNorm)) continue;
      if (/^(?:laptop|computadora|notebook|monitor)$/i.test(key) && (isAccessoryForDevice || !/\b(?:laptop|notebook|computadora|monitor|pc\s*gamer)\b/i.test(titleOnlyNorm))) continue;

      seen.add(key);
      out.push(clean);
      if (out.length >= maxTags) break;
    }
    return out;
  }

  function buildFallbackSeoTags(prodTitle = "", prodDesc = "", prodCategory = "", prodBrand = "") {
    const titleNorm = normalizeTagKey(prodTitle);
    const titleLower = String(prodTitle || "").toLowerCase();
    const candidates = [];

    const isPowerBank = /\bpower\s*bank\b|\bpowerbank\b|\bbater[ií]a\s+externa\b|\bcargador\s+port[aá]til\b/i.test(titleLower);
    const isCharger = !isPowerBank && /\bcargador(?:es)?\b|\bcharger\b|\bgan\b/i.test(titleLower);
    const isCable = /\bcable\b/i.test(titleLower);
    const isCoolingPad = /base.*refriger|cooler|refrigerac|cooling|enfriad|disipad|soporte.*laptop/i.test(titleLower);
    const isHub = /\bhub\b|\bdock\b|\bmultipuerto\b|\bdivisor\s+usb\b|\badaptador\s+(?:usb|multipuerto|ethernet|hdmi|otg|hub)\b/i.test(titleLower);
    const isJetFan = /jet\s*fan|soplador|turbina|aspiradora|aire\s*comprimido|duster/i.test(titleLower);
    const isController = /\b(mando|gamepad|joystick)\b/i.test(titleLower) || /\bcontrol\s+(gamer|inalambrico|para|bluetooth|hall|type-c|gamesir|xbox|ps4|ps5|switch)\b/i.test(titleLower);
    const isHeadphones = /auricular|aud[ií]fono|headset|earphone|headphone|earbud|airpod/i.test(titleLower);
    const isMousepad = /mousepad|mouse\s*pad|alfombrilla/i.test(titleLower);
    const isKeyboard = /\bteclado\b|\bkeyboard\b/i.test(titleLower);
    const isMouse = /\b(mouse|rat[oó]n)\b/i.test(titleLower) && !isMousepad;
    const isWifi = /repetidor|extensor|router|wi-?fi/i.test(titleLower);
    const isSpeaker = /parlante|bocina|speaker|altavoz/i.test(titleLower);
    const isWatch = /smartwatch|reloj/i.test(titleLower);
    const isAccessoryForDevice = /\b(?:para|soporte|base|cooler|cargador|cable|adaptador|funda|estuche|hub|multipuerto)\s+(?:laptop|notebook|pc|computadora|monitor)\b/i.test(titleNorm);
    const isLaptopOrPc = !isAccessoryForDevice && /\b(?:laptop|notebook|computadora|pc\s*gamer|monitor)\b/i.test(titleLower);
    const isCombo = /\bcombo\b|\bpack\b|\bpaquete\b|\bkit\b/i.test(titleLower);
    const isGaming = /\bgamer\b|\bgaming\b|\brgb\b/i.test(titleLower) || isKeyboard || isMouse || isController || isMousepad || isHeadphones;

    if (isCombo) {
      if (isGaming) candidates.push("combo gamer", "kit gamer", "setup gamer");
      else if (isCharger || isCable) candidates.push("combo carga rapida", "cargador y cable");
      else candidates.push("combo oferta", "pack oferta");
    }

    if (isCoolingPad) {
      candidates.push("base refrigeradora", "cooler laptop", "soporte laptop", "refrigeracion laptop", "cooler pad", "enfriador laptop", "ventilador laptop");
    }
    if (isHub) {
      candidates.push("hub usb", "hub multipuerto", "adaptador usb", "divisor usb", "puertos usb", "accesorios laptop");
    }
    if (isJetFan) {
      candidates.push("soplador de aire", "jet fan", "mini soplador", "limpiador pc", "aspiradora portatil", "aire comprimido");
    }
    if (isController) {
      candidates.push("mando gamer", "control gamer", "control inalambrico", "gamepad pc", "joystick", "control android");
    }
    if (isHeadphones) {
      candidates.push("audifonos gamer", "auriculares", "audifonos inalambricos", "headset gamer", "accesorios audio");
    }
    if (isMousepad) {
      candidates.push("mousepad gamer", "alfombrilla mouse", "tapete gamer", "accesorios setup");
    }
    if (isKeyboard) {
      if (/gamer|gaming|rgb/i.test(titleLower)) candidates.push("teclado gamer");
      if (/60\s*%|\b60\b|compacto/i.test(titleLower)) candidates.push("teclado 60", "teclado compacto");
      if (/rgb/i.test(titleLower)) candidates.push("teclado rgb");
      if (/mec[aá]nic/i.test(titleLower)) candidates.push("teclado mecanico");
      candidates.push("teclado pc", "perifericos pc");
    }
    if (isMouse) {
      if (/gamer|gaming|dpi|rgb/i.test(titleLower)) candidates.push("mouse gamer");
      if (/ergon[oó]m/i.test(titleLower)) candidates.push("mouse ergonomico");
      if (/rgb/i.test(titleLower)) candidates.push("mouse rgb");
      if (/inal[aá]mbric|wireless/i.test(titleLower)) candidates.push("mouse inalambrico");
      candidates.push("mouse optico", "mouse pc");
    }
    if (isCharger) {
      const wattMatch = titleNorm.match(/\b(\d{2,3}w)\b/);
      candidates.push("cargador rapido", "cargador usb c", "carga rapida", "cubo cargador");
      if (wattMatch) candidates.push(`cargador ${wattMatch[1]}`);
      candidates.push("cargador celular", "cargador tipo c");
    }
    if (isCable) {
      if (/usb[\s-]*c|tipo[\s-]*c|type[\s-]*c/i.test(titleLower)) candidates.push("cable usb c", "cable tipo c");
      candidates.push("cable carga rapida");
      const lenMatch = titleNorm.match(/\b(\d+\s*(?:m|metros?))\b/);
      if (lenMatch) candidates.push(`cable ${lenMatch[1].replace(/\s+/g, " ")}`);
      candidates.push("cable celular");
    }
    if (isPowerBank) {
      candidates.push("power bank", "bateria externa", "cargador portatil", "carga rapida", "accesorios celular");
    }
    if (isWifi) {
      candidates.push("repetidor wifi", "router wifi", "extensor wifi", "redes internet", "accesorios red");
    }
    if (isSpeaker) {
      candidates.push("parlante bluetooth", "bocina portatil", "altavoz", "audio portatil");
    }
    if (isWatch) {
      candidates.push("smartwatch", "reloj inteligente", "reloj deportivo", "accesorios celular");
    }
    if (isLaptopOrPc) {
      candidates.push("laptop", "computadora", "pc gamer", "computacion");
    }

    if (prodBrand && String(prodBrand).trim()) {
      candidates.push(String(prodBrand).trim().toLowerCase());
    }

    const stop = new Set(["con", "para", "por", "las", "los", "una", "uno", "este", "nuevo", "nueva", "caja", "del", "que", "original", "garantia", "combo", "pack", "edition", "white", "black", "mini", "rapido", "rapida"]);
    const words = titleNorm
      .split(/\s+/)
      .filter(w => w.length >= 3 && !stop.has(w));

    candidates.push(...words);
    for (let i = 0; i < words.length - 1; i++) {
      candidates.push(`${words[i]} ${words[i + 1]}`);
    }

    if (isCharger || isCable || isPowerBank || isWatch) candidates.push("accesorios celular");
    if (isGaming) {
      candidates.push("gamer", "gaming");
    }
    candidates.push("nuevo en caja", "juigalpa", "nicaragua");

    return sanitizeSeoTags(candidates, { title: prodTitle, description: "", category: prodCategory, brand: prodBrand }, 20);
  }

  function isComboNoiseLine(line) {
    if (!line) return true;
    const low = line.toLowerCase();
    if (low.includes("precio") || low.includes("$") || low.includes("c$") || /\bnio\b/i.test(low)) return true;
    if (low.includes("whatsapp") || low.includes("contacto:") || low.includes("5843") || low.includes("teléfono") || low.includes("pedidos")) return true;
    if (low.includes("entrega gratis") || low.includes("cargotrans") || low.includes("envíos a todo") || low.includes("entregas personales") || low.includes("puntos céntricos") || low.includes("entregas y envíos")) return true;
    if (low.includes("30 días de garantía") || low.includes("garantía:") || low.includes("garantía directa") || low.includes("garantía & respaldo") || low.includes("cobertura oficial")) return true;
    if (low.includes("características principales") || low.includes("lo que incluye y") || low.includes("the wired club")) return true;
    if (low.includes("especificaciones técnicas") || low.includes("especificaciones:") || low.includes("¿qué incluye") || low.includes("contenido del paquete") || low.includes("paquete incluye")) return true;
    if (/^(¡?olvídate|¡?dile adiós|¡?despídete|bienvenido|disfruta de|excelente para|este paquete especial)/i.test(low)) return true;
    if (/manual de usuario|manual de fábrica|manual del usuario/i.test(low)) return true;
    return false;
  }

  function condenseComboBulletSentence(rawLine) {
    let clean = String(rawLine || "")
      .replace(/^[•\-\*–—●▪▫‣◦▸►]\s*(?:🚀\s*)?/g, "")
      .replace(/^\d+[\.\)]\s*/, "")
      .replace(/¡(?:[dD]ile adiós|[oO]lvídate|[dD]espídete|adiós)[^!]+!\s*/gi, "")
      .replace(/\bVelocidad de Transferencia\s+Blazing Fast\b/gi, "Alta Velocidad")
      .replace(/\bBlazing Fast\b/gi, "Alta Velocidad")
      .replace(/\bExpansión Masiva de\s*/gi, "")
      .replace(/¡([^!]+)!/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (clean.length < 5) return "";

    // Conservar oraciones completas en viñetas largas sin cortar palabras ni usar "..."
    const sentences = clean
      .replace(/([.!?])(\s+)(?=[A-ZÁÉÍÓÚÑ])/g, "$1\n")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean);
    if (sentences.length > 1) {
      clean = (sentences[0].length < 40 && (sentences[0].length + 1 + sentences[1].length) <= 115)
        ? `${sentences[0]} ${sentences[1]}`
        : sentences[0];
    }

    if (clean.length > 120) {
      clean = clean.replace(/,?\s+(?:ideal|perfecto|diseñado|pensado)\s+para\s+(?:que\s+)?(?:disfrutes|eleves|lleves|aproveches|obtener)\b[^.]*(\.?)$/i, "$1").trim();
    }
    return clean;
  }

  function stripLeadingEmojis(str = "") {
    return String(str || "")
      .replace(/^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\u20E3|\s)+/u, "")
      .trim();
  }

  function formatComboBulletsList(rawLines = [], maxBullets = 4) {
    const out = [];
    const seen = new Set();
    const EMOJI_START_RE = /^(\u00a9|\u00ae|[\u2100-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/;

    for (const raw of rawLines) {
      if (isComboNoiseLine(raw)) continue;
      const clean = condenseComboBulletSentence(raw);
      if (clean.length < 5 || /\.{3}\s*$|…\s*$/.test(clean)) continue;
      const key = buildBulletCanonicalKey(clean) || clean.replace(EMOJI_START_RE, "").toLowerCase().trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(EMOJI_START_RE.test(clean) ? clean : `${getContextualEmojiForFeature(clean)} ${clean}`);
      if (out.length >= maxBullets) break;
    }
    return out;
  }

  function cleanComboItemBullets(rawDesc = "", maxBullets = 4) {
    let lines = String(rawDesc || "")
      .split("\n")
      .map(l => l.trim())
      .filter(l => l && !isComboNoiseLine(l));

    if (lines.length === 1) {
      const splitParagraph = lines[0]
        .replace(/\s+(?=[•▸►]\s*\S)/g, "\n")
        .replace(/\.(\s+)(?=[A-ZÁÉÍÓÚÑ0-9•])/g, ".\n")
        .split("\n")
        .map(s => s.trim())
        .filter(Boolean);
      if (splitParagraph.length > 1) lines = splitParagraph;
    }

    const isFeatureLine = (l) => /^[•\-\*–—●▪▫‣◦▸►]|^(\u00a9|\u00ae|[\u2100-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/.test(l) || /^[^:]{3,45}:\s+\S/.test(l);
    if (lines.length > 2 && lines.filter(isFeatureLine).length >= 2 && !isFeatureLine(lines[0])) {
      lines = lines.slice(1);
    }

    return formatComboBulletsList(lines, maxBullets);
  }

  function buildComboMarketplaceCopyApi(prodTitle, items = [], comboUsdVal = 0, comboNioVal = 0, aiBulletsByItem = null) {
    const NUMBER_EMOJIS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣"];
    const maxBulletsPerItem = items.length >= 3 ? 3 : 4;
    let sumUsd = 0;
    let sumNio = 0;

    const sections = items.map((it, idx) => {
      const numEmoji = NUMBER_EMOJIS[idx] || `${idx + 1}.`;
      const rawItemTitle = String(it?.title || it?.name || `Artículo ${idx + 1}`).trim();
      const itemTitle = stripLeadingEmojis(rawItemTitle) || rawItemTitle;
      const rawUsd = Number(
        it?.residualPriceUsd !== undefined && it?.residualPriceUsd !== null && it?.residualPriceUsd !== "" && Number(it.residualPriceUsd) > 0
          ? it.residualPriceUsd
          : (it?.priceUsd || 0)
      );
      const itemUsd = Number.isFinite(rawUsd) ? Number(rawUsd.toFixed(2)) : 0;
      const itemNio = (it?.residualPriceNio != null && Number(it.residualPriceNio) > 0)
        ? Math.round(Number(it.residualPriceNio))
        : Math.round(itemUsd * 37.0);
      sumUsd += itemUsd;
      sumNio += itemNio;

      const aiList = Array.isArray(aiBulletsByItem) && Array.isArray(aiBulletsByItem[idx])
        ? formatComboBulletsList(aiBulletsByItem[idx], maxBulletsPerItem)
        : [];
      const bullets = aiList.length > 0 ? aiList : cleanComboItemBullets(it?.description || "", maxBulletsPerItem);

      const finalBullets = bullets.length > 0
        ? bullets.join("\n")
        : "✅ Artículo original verificado en tienda\n⚡ Alto desempeño y compatibilidad garantizada";
      const priceLine = itemUsd > 0
        ? `💵 Precio individual por separado: C$ ${itemNio.toLocaleString("en-US")} ($${itemUsd.toFixed(2)} USD)`
        : `💵 Incluido en el paquete`;
      return `${numEmoji} ${itemTitle}\n\n${finalBullets}\n\n${priceLine}`;
    });

    sumUsd = Number(sumUsd.toFixed(2));
    const comboNio = Number(comboNioVal) > 0 ? Math.round(Number(comboNioVal)) : Math.round((Number(comboUsdVal) || 0) * 37.0);
    const comboUsd = Number((Number(comboUsdVal) > 0 ? Number(comboUsdVal) : (comboNio / 37.0)).toFixed(2));
    const savingsNio = Math.max(0, sumNio - comboNio);
    const savingsUsd = Math.max(0, Number((sumUsd - comboUsd).toFixed(2)));
    const savingsPct = sumNio > 0 ? Math.round((savingsNio / sumNio) * 100) : 0;

    const compLines = [
      `• Precio individual acumulado: C$ ${sumNio.toLocaleString("en-US")} ($${sumUsd.toFixed(2)} USD)`,
      `• Precio especial en COMBO: C$ ${comboNio.toLocaleString("en-US")} ($${comboUsd.toFixed(2)} USD)`
    ];
    if (savingsNio > 0) {
      compLines.push("", `🔥 ¡Ahorras C$ ${savingsNio.toLocaleString("en-US")} ($${savingsUsd.toFixed(2)} USD · ${savingsPct}% OFF) llevando el combo completo!`);
    }

    return `📦 PACK COMBO ${items.length} EN 1 — ${items.length} ARTÍCULOS INCLUIDOS:

${sections.join("\n\n")}

💰 COMPARATIVA DE PRECIO:
${compLines.join("\n")}

🛡️ GARANTÍA & RESPALDO:
• Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
• Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
• Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

📲 PEDIDOS Y ATENCIÓN DIRECTA:
• WhatsApp / Teléfono: 5843-8412
📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses`;
  }

  const isComboListing = Boolean(isCombo && Array.isArray(comboItems) && comboItems.length >= 2);
  const comboTagTitle = isComboListing
    ? `${title} ${comboItems.map(it => it?.title || it?.name || "").join(" ")}`.trim()
    : title;
  const comboDescription = isComboListing ? buildComboMarketplaceCopyApi(title, comboItems, priceUsd, priceNio) : "";
  const comboTagContext = isComboListing ? "" : description;

  if (GROQ_KEYS.length === 0 && OPENROUTER_KEYS.length === 0 && !OMNIROUTE_KEY) {
    return res.status(200).json({
      marketTitle: title.slice(0, 75),
      marketDescription: isComboListing ? comboDescription : buildFallbackMarketplaceCopy(title, description),
      categorySuggestion: "Videojuegos y Consolas",
      seoTags: buildFallbackSeoTags(comboTagTitle, comboTagContext, category, brand),
      tagSource: "fallback",
      aiProvider: "fallback",
      aiModel: null
    });
  }

  const systemPrompt = `Eres un redactor comercial técnico y conciso para Facebook Marketplace en Nicaragua (MeltyDeays · The Wired Club).
Tu objetivo es redactar publicaciones DIRECTAS, PROFESIONALES y COMPACTAS (MOBILE-FIRST), optimizadas para lectura ágil en teléfonos móviles sin saturar la pantalla.

REGLAS ESTRICTAS DE REDACCIÓN DIRECTA (ZERO-FLUFF & SIN RELLENO):
1. "marketTitle": Máximo 75 caracteres. Atractivo, incluye producto, marca/modelo, estado (Nuevo/Garantía). PROHIBIDO incluir precios en el título.
2. "marketDescription":
   - PROHIBIDO TERMINANTEMENTE mencionar precios o montos de dinero en el texto de la descripción (el precio se ingresa exclusivamente en la casilla nativa de precio de Marketplace).
   - CERO FRASES INFLADAS O RELLENO PUBLICITARIO: Prohibido usar frases vacías como "¡Olvídate de...!", "¡Dile adiós a...!", "Blazing Fast", "Expansión masiva", "Increíble", "Revolucionario", "El mejor del mercado". Ve directo a las especificaciones técnicas y utilidad práctica.
   - En productos de conectividad o almacenamiento, destacar que la sincronización de datos es fluida y sin demoras.
   - MÁXIMO 4 A 5 VIÑETAS en "⚡ CARACTERÍSTICAS PRINCIPALES:":
     • Cada viñeta debe ser CORTA (máximo 1 línea en celular, ~70-90 caracteres), directa y concreta.
     • Cada viñeta DEBE iniciar con su propio emoji temático contextual adecuado (🔌 puertos/cables, ⚡ velocidad/potencia, 🔋 energía/batería, 💻 compatibilidad, 📦 diseño/portabilidad, 🌪️ ventilación, etc.).
     • Prohibido repetir el mismo emoji en todas las líneas.
     • Prohibido listar cosas irrelevantes como "manual de usuario" o repetir secciones técnicas.
   - ESTRUCTURA COMPACTA Y DIRECTA (Máximo 15 a 18 líneas totales):
     [Icono contextual] [Nombre conciso del producto]

     ⚡ CARACTERÍSTICAS PRINCIPALES:
     • [Emoji] [Dato técnico directo 1]
     • [Emoji] [Dato técnico directo 2]
     • [Emoji] [Dato técnico directo 3]
     • [Emoji] [Dato técnico directo 4]
     • [Emoji] [Dato técnico directo 5 (opcional)]

     🛡️ GARANTÍA & RESPALDO:
     • Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

     🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
     • Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
     • Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

     📲 PEDIDOS Y ATENCIÓN DIRECTA:
     • WhatsApp / Teléfono: 5843-8412
     • 📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses
3. "categorySuggestion": Categoría recomendada de Facebook Marketplace.
4. "seoTags": Arreglo de EXACTAMENTE 20 etiquetas (tags) en minúsculas para el campo nativo de Marketplace.
   - REGLA DE ORO DE ETIQUETAS: DEBEN SER 100% COHERENTES Y RELEVANTES AL PRODUCTO REAL.
   - PROHIBIDO TERMINANTEMENTE incluir términos de categorías no afines (ej: si es una base refrigeradora o hub, PROHIBIDO incluir "mando", "control", "bluetooth", "auriculares", "teclado").
   - Las 20 etiquetas deben cubrir: tipo de producto, sinónimos populares de búsqueda, modelo, marca, compatibilidad directa, ciudad ("juigalpa", "managua", "nicaragua") y estado ("nuevo en caja").
   - Formato: Minúsculas, sin '#', sin comas, máximo 3 palabras por tag.

Responde ÚNICAMENTE un objeto JSON válido con las claves: "marketTitle", "marketDescription", "categorySuggestion", "seoTags".`;

  const comboBulletsPerItem = isComboListing && comboItems.length >= 3 ? 3 : 4;
  const comboSystemPrompt = isComboListing ? `Eres un redactor comercial técnico y conciso para Facebook Marketplace en Nicaragua (MeltyDeays · The Wired Club).
Tu tarea es generar el título, categoría, 20 etiquetas SEO y las viñetas clave POR SEPARADO de cada producto de un COMBO (${comboItems.length} productos), optimizadas para lectura rápida en móvil.

REGLAS ESTRICTAS:
1. "marketTitle": Máximo 75 caracteres. Claro, atractivo y sin precios.
2. "comboItemsBullets": Arreglo de EXACTAMENTE ${comboItems.length} arreglos (uno por cada producto del combo, en el mismo orden).
   - Cada producto debe tener de 3 a ${comboBulletsPerItem} viñetas con sus mejores datos clave técnicos/funcionales (NUNCA mezcles datos de un producto en otro).
   - Cada viñeta debe ser una FRASE COMPLETA, RÁPIDA Y ESCANEABLE (~45 a 85 caracteres, máx. 1 línea), iniciando con 1 emoji contextual adecuado (📐, ⌨️, 🎯, ⚡, 🖐️, 🌈, 🔋, 🔌, 💻, etc.).
   - PROHIBIDO cortar palabras o frases, PROHIBIDO terminar con "..." o "etc.", PROHIBIDO relleno publicitario ("¡Olvídate de...!", "Increíble", "El mejor") y PROHIBIDO mencionar precios, WhatsApp, envíos o garantía en las viñetas.
3. "categorySuggestion": Categoría recomendada de Facebook Marketplace.
4. "seoTags": EXACTAMENTE 20 búsquedas reales de compradores en Nicaragua en minúsculas, 100% específicas de los artículos del combo (marca, modelo, tipo exacto de cada producto incluido y ciudad). PROHIBIDO inventar categorías que NO pertenecen al combo (si es cargador y cable, PROHIBIDO "hub", "setup gamer", "power bank" o "laptop"). Máx. 3 palabras por tag, sin '#' ni comas.

Responde ÚNICAMENTE un objeto JSON válido con las claves: "marketTitle", "comboItemsBullets", "categorySuggestion", "seoTags".` : systemPrompt;

  const userPrompt = isComboListing
    ? `Combo (${comboItems.length} productos): ${title}\n\nProductos incluidos:\n${comboItems.map((it, idx) => `Producto ${idx + 1}: ${it?.title || it?.name || `Artículo ${idx + 1}`}\nDetalles: ${it?.description || "Sin detalles"}`).join("\n\n")}`
    : `Producto: ${title}
Detalles técnicos o descripción web: ${description}
(Nota: NUNCA incluyas menciones de precio en el texto de la descripción)`;

  const aiRes = await callAiCascade({
    temperature: 0.3,
    maxTokens: 1200,
    expectJson: true,
    messages: [
      { role: "system", content: comboSystemPrompt },
      { role: "user", content: userPrompt }
    ]
  });

  if (aiRes?.parsed && (aiRes.parsed.marketDescription || aiRes.parsed.comboItemsBullets || aiRes.parsed.seoTags)) {
    const parsed = aiRes.parsed;
    const sanitizedTags = sanitizeSeoTags(parsed.seoTags, { title: comboTagTitle, description: "", category, brand }, 20);
    const fallbackComboTags = buildFallbackSeoTags(comboTagTitle, comboTagContext, category, brand);
    parsed.seoTags = sanitizedTags.length >= 6
      ? sanitizeSeoTags([...sanitizedTags, ...fallbackComboTags], { title: comboTagTitle, description: "", category, brand }, 20)
      : fallbackComboTags;
    if (isComboListing) {
      parsed.marketDescription = buildComboMarketplaceCopyApi(title, comboItems, priceUsd, priceNio, parsed.comboItemsBullets);
    } else if (parsed.marketDescription) {
      parsed.marketDescription = deduplicateDescriptionBullets(parsed.marketDescription);
    }
    parsed.aiProvider = aiRes.provider;
    parsed.aiModel = aiRes.model;
    parsed.tagSource = sanitizedTags.length >= 6 ? aiRes.provider : "fallback";
    return res.status(200).json(parsed);
  }

  return res.status(200).json({
    marketTitle: title.slice(0, 75),
    marketDescription: isComboListing ? comboDescription : buildFallbackMarketplaceCopy(title, description),
    categorySuggestion: "Videojuegos y Consolas",
    seoTags: buildFallbackSeoTags(comboTagTitle, comboTagContext, category, brand),
    tagSource: "fallback",
    aiProvider: "fallback",
    aiModel: null
  });
};
