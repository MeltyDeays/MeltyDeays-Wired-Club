import { roundToCleanNio } from "../utils/PriceNormalizer.js";

/**
 * Detecta de forma determinista si una URL de CDN de Facebook (fbcdn.net / scontent)
 * contiene un token 'oe' expirado o ausente que causaría un error 403 Forbidden.
 */
export function isExpiredFbUrl(url) {
  if (!url || typeof url !== "string") return false;
  if (!url.includes("fbcdn.net") && !url.includes("scontent.")) return false;
  const match = url.match(/[?&]oe=([a-fA-F0-9]+)/);
  if (!match || !match[1]) return true;
  const expSec = parseInt(match[1], 16);
  if (isNaN(expSec) || expSec * 1000 <= Date.now()) return true;
  return false;
}

const SPEC_LEADING_EMOJI_RE = /^((?:\p{Extended_Pictographic}|\uFE0F|\u200D|[\u2600-\u27BF])+)\s*/u;
const LEADING_BULLET_RE = /^(?:[•▸►✓✔]\s*|[-\*]\s+|\d+[.)]\s+)/;

export function stripSpecMarkdown(str = "") {
  return String(str || "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveSpecSectionTheme(label = "", sectionIndex = 0) {
  const txt = String(label || "").toLowerCase();
  if (/contenido|paquete|caja|incluye/.test(txt)) return "package";
  if (/rendimiento|potencia|velocidad|motor|energ[ií]a|bater[ií]a|carga|uso|desempe[ñn]o|experiencia/.test(txt)) return "performance";
  if (/dise[ñn]o|construcci[oó]n|material|medida|dimensi[oó]n|peso|ergonom|seguridad|resistencia|protecci[oó]n|cuerpo|chasis/.test(txt)) return "design";
  if (/conectividad|compatibilidad|puerto|cable|inal[aá]mbric|bluetooth|wifi|red|alcance/.test(txt)) return "connectivity";
  if (/funci[oó]n|extra|control|modo|iluminaci[oó]n|pantalla|audio|sonido|tecnolog|especificaci|caracter[ií]stica/.test(txt)) return "features";
  const palette = ["performance", "design", "connectivity", "features"];
  return palette[Math.abs(Number(sectionIndex) || 0) % palette.length];
}

const KNOWN_SUBGROUP_HEADER_RE = /^(?:contenido\s+del\s+paquete|rendimiento(?:\s+y\s+experiencia)?|dise[ñn]o(?:\s+y\s+construcci[oó]n)?|conectividad(?:\s+y\s+compatibilidad)?|potencia(?:\s+y\s+(?:bater[ií]a|uso))?|seguridad(?:\s+y\s+dise[ñn]o)?|materiales(?:\s+y\s+(?:medidas|dimensiones))?|funciones(?:\s+(?:extra|principales|adicionales))?|especificaciones(?:\s+(?:t[eé]cnicas|principales))?|caracter[ií]sticas(?:\s+principales)?|iluminaci[oó]n(?:\s+y\s+pantalla)?|audio(?:\s+y\s+sonido)?|ergonom[ií]a(?:\s+y\s+dise[ñn]o)?|controles(?:\s+y\s+modos)?|bater[ií]a(?:\s+y\s+carga)?|compatibilidad(?:\s+y\s+uso)?|detalle(?:s)?\s+t[eé]cnicos?|resumen\s+t[eé]cnico)$/i;

export function classifySpecLine(rawSpec, context = {}) {
  const raw = String(rawSpec || "").trim();
  const hadBullet = LEADING_BULLET_RE.test(raw);
  let text = raw.replace(LEADING_BULLET_RE, "").trim();
  if (!text) return { kind: "empty", icon: "", label: "", value: "", text: "", theme: "default" };

  let icon = null;
  const emojiMatch = text.match(SPEC_LEADING_EMOJI_RE);
  if (emojiMatch && emojiMatch[1]) {
    icon = emojiMatch[1].trim();
    text = text.slice(emojiMatch[0].length).trim();
  }

  const cleanText = stripSpecMarkdown(text);
  if (!cleanText) return { kind: "empty", icon: icon || "", label: "", value: "", text: "", theme: "default" };

  if (icon === "⚠️" || /^revisar\s+en\s+im[aá]genes\s*:/i.test(cleanText)) {
    return {
      kind: "alert",
      icon: icon || "⚠️",
      label: "Revisar en imágenes",
      value: cleanText.replace(/^revisar\s+en\s+im[aá]genes\s*:?\s*/i, "").trim() || cleanText,
      text: cleanText,
      theme: "alert"
    };
  }

  const isPackageHeader = /^contenido\s+del\s+paquete\s*:?$/i.test(cleanText);
  const isBoldOnlyHeader = /^(?:\*\*[^*]+\*\*(?:\s+y\s+\*\*[^*]+\*\*)?:?|__[^_]+__:?)$/i.test(text) && !/:\s+\S/.test(cleanText);
  const colonIdx = cleanText.indexOf(":");
  const hasTrailingColonOnly = colonIdx > 0 && colonIdx === cleanText.length - 1 && cleanText.length <= 64;
  const hasKvValue = colonIdx > 0 && colonIdx < cleanText.length - 1 && cleanText.slice(colonIdx + 1).trim().length > 0;
  const labelWithoutColon = cleanText.replace(/:$/, "").trim();
  const wordCount = labelWithoutColon.split(/\s+/).filter(Boolean).length;
  const looksLikeSubgroupPhrase = !hadBullet && !context.inPackageSection && !hasKvValue &&
    wordCount >= 1 && wordCount <= 5 && labelWithoutColon.length <= 48 &&
    !/\d+\s*(?:v|w|hz|mah|mm|cm|kg|g|ml|gb|tb|fps|dpi|db|hrs?|h)\b/i.test(labelWithoutColon) &&
    /^[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñ]+(?:\s+(?:y|e|de|del|en|con|para|[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñ]+)){0,4}$/.test(labelWithoutColon);

  const isSectionHeader = isPackageHeader || isBoldOnlyHeader || hasTrailingColonOnly ||
    (!hadBullet && !context.inPackageSection && !hasKvValue && (KNOWN_SUBGROUP_HEADER_RE.test(labelWithoutColon) || looksLikeSubgroupPhrase));

  if (isSectionHeader) {
    const label = labelWithoutColon;
    return {
      kind: "section",
      icon: icon || (isPackageHeader ? "📦" : "✦"),
      label,
      value: "",
      text: label,
      theme: resolveSpecSectionTheme(label, context.sectionIndex || 0)
    };
  }

  if (colonIdx > 0 && colonIdx < 48 && hasKvValue) {
    const key = stripSpecMarkdown(cleanText.slice(0, colonIdx)).replace(/:+$/, "").trim();
    const val = stripSpecMarkdown(cleanText.slice(colonIdx + 1)).trim();
    return {
      kind: "kv",
      icon: icon || "✦",
      label: key,
      value: val,
      text: `${key}: ${val}`,
      theme: "default"
    };
  }

  return {
    kind: "text",
    icon: icon || "▸",
    label: "",
    value: cleanText,
    text: cleanText,
    theme: "default"
  };
}

const PKG_STOPWORDS = new Set([
  "de", "del", "para", "con", "en", "la", "el", "los", "las",
  "un", "una", "unos", "unas", "y", "o", "por", "sin", "al",
  "incluye", "adicional", "gratis", "extra"
]);

const PKG_SYNONYMS = new Map([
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

const PKG_QUALIFIERS = new Set([
  "2.4", "2.4g", "24", "ghz", "hz", "usb", "usbc", "inalambrico", "inalambrica",
  "wireless", "negro", "negra", "blanco", "blanca", "rojo", "roja", "azul",
  "original", "protector", "protectora", "protectores", "gaming", "gamer", "carga"
]);

const PKG_IFACES = new Set([
  "usbc", "hdmi", "vga", "displayport", "aux", "lightning", "microusb", "ethernet", "xlr", "rca"
]);

const PKG_INVARIANT_TOKENS = new Set([
  "gratis", "menos", "lejos", "plus", "wireless", "bluetooth", "fps", "ips", "abs",
  "ios", "macos", "windows", "gris", "tres", "dos", "seis", "gas", "usb", "usbc",
  "microusb", "ghz", "hz", "mah", "rgb", "led", "lcd", "pcs", "aux", "vga", "hdmi",
  "xlr", "rca", "chasis", "stylus", "status", "bonus", "virus", "campus", "focus",
  "oasis", "dosis", "crisis", "tesis", "analisis", "tenis", "antes", "despues",
  "ademas", "entonces", "apenas", "mientras", "detras", "atras", "lunes", "martes",
  "jueves", "viernes", "bus"
]);

const PKG_LOANWORD_PLURALS = new Set([
  "grips", "kits", "sets", "skates", "docks", "leds", "chips", "pads", "packs",
  "fans", "pins", "clips", "plugs", "hubs", "ports", "slots", "keycaps", "earbuds",
  "switches", "caps", "stands", "straps", "mounts"
]);

export function singularizeSpanishToken(rawToken = "") {
  const tok = String(rawToken || "").trim().toLowerCase();
  if (!tok || tok.length < 4 || /^\d/.test(tok) || PKG_INVARIANT_TOKENS.has(tok)) {
    return tok;
  }
  if (PKG_LOANWORD_PLURALS.has(tok)) {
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

function normalizePackageItemTokens(rawText = "") {
  const strippedPrefix = String(rawText || "").replace(/^\s*(?:[•▸►✓✔]\s*|[-\*]\s+|\d+[.)]\s+)+/, "").trim();
  const norm = stripSpecMarkdown(strippedPrefix)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^\s*\d+[.)]\s+/, "")
    .replace(/\b(?:usb[\s\-]*c|type[\s\-]*c|tipo[\s\-]*c)\b/g, "usbc")
    .replace(/\bmicro[\s\-]*usb\b/g, "microusb")
    .replace(/\b2\.4\s*g(?:hz)?\b/g, "2.4ghz")
    .replace(/[^a-z0-9.\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const canonSet = new Set();
  const coreSet = new Set();
  const numSet = new Set();
  const ifaceSet = new Set();
  const singularTokens = [];

  for (const tok of norm.split(/\s+/).filter(Boolean)) {
    if (PKG_STOPWORDS.has(tok)) continue;
    if (tok === "2.4ghz") {
      canonSet.add("2.4");
      canonSet.add("ghz");
      singularTokens.push("2.4", "ghz");
      continue;
    }
    const cleanTok = tok.replace(/^\.+|\.+$/g, "");
    if (!cleanTok) continue;
    const singularTok = singularizeSpanishToken(cleanTok);
    singularTokens.push(singularTok);
    const mapped = PKG_SYNONYMS.get(cleanTok) || PKG_SYNONYMS.get(singularTok) || singularTok;
    canonSet.add(mapped);
    if (!PKG_QUALIFIERS.has(cleanTok) && !PKG_QUALIFIERS.has(singularTok) && !PKG_QUALIFIERS.has(mapped)) {
      coreSet.add(mapped);
    }
    if (PKG_IFACES.has(cleanTok)) ifaceSet.add(cleanTok);
    if (/^\d+(?:[a-z]+)?$/.test(cleanTok) && !/^(?:2\.4|24|5|5\.0|5\.3|5\.4|3\.0|2\.0)$/.test(cleanTok)) {
      numSet.add(cleanTok);
    }
  }
  const bulletKey = singularTokens.length > 0 ? Array.from(new Set(singularTokens)).sort().join("|") : norm;
  return { norm, bulletKey, canonSet, coreSet: coreSet.size > 0 ? coreSet : canonSet, numSet, ifaceSet };
}

function arePackageEntriesEquivalent(aText = "", bText = "") {
  const a = normalizePackageItemTokens(aText);
  const b = normalizePackageItemTokens(bText);
  if (!a.norm || !b.norm) return false;
  if (a.norm === b.norm) return true;

  if (a.numSet.size > 0 && b.numSet.size > 0) {
    const sameNums = a.numSet.size === b.numSet.size && [...a.numSet].every(n => b.numSet.has(n));
    if (!sameNums) return false;
  }
  if (a.ifaceSet.size > 0 && b.ifaceSet.size > 0) {
    if (![...a.ifaceSet].some(i => b.ifaceSet.has(i))) return false;
  }
  if (a.coreSet.size === 0 || b.coreSet.size === 0) return false;
  const [smallCore, largeCore] = a.coreSet.size <= b.coreSet.size ? [a.coreSet, b.coreSet] : [b.coreSet, a.coreSet];
  if ([...smallCore].every(t => largeCore.has(t)) && smallCore.size >= 1) {
    if (smallCore.size === largeCore.size) return true;
    const [smallCanon, largeCanon] = a.canonSet.size <= b.canonSet.size ? [a.canonSet, b.canonSet] : [b.canonSet, a.canonSet];
    if ([...smallCanon].every(t => largeCanon.has(t))) return true;
  }
  return false;
}

function scorePackageEntryText(text = "") {
  const norm = normalizePackageItemTokens(text).norm;
  if (!norm) return 0;
  return norm.split(/\s+/).filter(Boolean).length * 100 + norm.length;
}

export function classifyProductSpecs(specs = []) {
  const out = [];
  let inPackageSection = false;
  let sectionIndex = 0;
  let packageOutIndices = [];
  const nonPkgBulletMap = new Map();
  for (const rawSpec of Array.isArray(specs) ? specs : []) {
    const entry = classifySpecLine(rawSpec, { inPackageSection, sectionIndex });
    if (entry.kind === "empty") continue;
    if (entry.kind === "section") {
      inPackageSection = entry.theme === "package";
      packageOutIndices = [];
      sectionIndex++;
      out.push(entry);
      continue;
    }
    if (inPackageSection && entry.kind !== "alert") {
      const dupOutIdx = packageOutIndices.find(idx => arePackageEntriesEquivalent(out[idx]?.text, entry.text));
      if (dupOutIdx !== undefined) {
        if (scorePackageEntryText(entry.text) > scorePackageEntryText(out[dupOutIdx].text)) {
          const prevIcon = out[dupOutIdx].icon;
          out[dupOutIdx] = {
            ...entry,
            icon: entry.icon && entry.icon !== "▸" && entry.icon !== "🎁" ? entry.icon : (prevIcon || entry.icon)
          };
        }
        continue;
      }
      packageOutIndices.push(out.length);
    } else if (!inPackageSection && entry.kind !== "alert") {
      const key = normalizePackageItemTokens(entry.text).bulletKey;
      if (key) {
        if (nonPkgBulletMap.has(key)) {
          const prevOutIdx = nonPkgBulletMap.get(key);
          if (scorePackageEntryText(entry.text) > scorePackageEntryText(out[prevOutIdx]?.text)) {
            const prevIcon = out[prevOutIdx].icon;
            out[prevOutIdx] = {
              ...entry,
              icon: entry.icon && entry.icon !== "▸" && entry.icon !== "✦" ? entry.icon : (prevIcon || entry.icon)
            };
          }
          continue;
        }
        nonPkgBulletMap.set(key, out.length);
      }
    }
    out.push(entry);
  }
  return out;
}

export function countProductSpecs(specs = []) {
  return classifyProductSpecs(specs).filter(entry => entry.kind !== "section").length;
}

export function parseProductDescription(rawText) {
  if (!rawText || typeof rawText !== "string" || !rawText.trim()) {
    const defaultSpecs = [
      "Entrega física y prueba técnica en mostrador",
      "Garantía oficial MeltyDeays por 30 días",
      "Soporte directo para miembros Wired Club"
    ];
    const classifiedSpecs = classifyProductSpecs(defaultSpecs);
    return {
      intro: "Artículo oficial verificado de la tienda MeltyDeays.",
      specs: defaultSpecs,
      rawSpecs: defaultSpecs,
      classifiedSpecs,
      specsCount: defaultSpecs.length,
      hasSpecs: true,
      fullText: ""
    };
  }

  const trimmed = rawText.trim();

  // 1. Si contiene saltos de línea explícitos
  if (trimmed.includes("\n")) {
    const lines = trimmed.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length > 1) {
      let intro = stripSpecMarkdown(lines[0]);
      let rawSpecs = lines.slice(1);
      if (intro.length <= 4 && rawSpecs.length > 0) {
        intro = intro + " " + stripSpecMarkdown(rawSpecs[0]);
        rawSpecs = rawSpecs.slice(1);
      }
      rawSpecs = rawSpecs.map(l => l.trim()).filter(Boolean);
      const specs = rawSpecs.map(l => l.replace(LEADING_BULLET_RE, "").trim()).filter(Boolean);
      const classifiedSpecs = classifyProductSpecs(rawSpecs);
      const specsCount = classifiedSpecs.filter(entry => entry.kind !== "section").length;
      return {
        intro,
        specs,
        rawSpecs,
        classifiedSpecs,
        specsCount,
        hasSpecs: specs.length > 0,
        fullText: trimmed
      };
    }
  }

  // 2. Si es texto continuo con viñetas o emojis de especificación
  const bulletPattern = /(?:^|\s)(?=[•▸✓✔]|\p{Extended_Pictographic}(?:\uFE0F)?|-(?=\s))/u;
  const rawParts = trimmed.split(bulletPattern).map(p => p.trim()).filter(Boolean);

  if (rawParts.length > 1) {
    const parts = [];
    for (let i = 0; i < rawParts.length; i++) {
      const part = rawParts[i];
      if (part.length <= 3 && parts.length > 0) {
        parts[parts.length - 1] += " " + part;
      } else {
        parts.push(part);
      }
    }

    if (parts.length > 1) {
      let intro = stripSpecMarkdown(parts[0]);
      const rawSpecs = parts.slice(1).map(l => l.trim()).filter(Boolean);
      const specs = rawSpecs.map(l => l.replace(LEADING_BULLET_RE, "").trim()).filter(Boolean);
      const classifiedSpecs = classifyProductSpecs(rawSpecs);
      const specsCount = classifiedSpecs.filter(entry => entry.kind !== "section").length;
      return {
        intro,
        specs,
        rawSpecs,
        classifiedSpecs,
        specsCount,
        hasSpecs: specs.length > 0,
        fullText: trimmed
      };
    }
  }

  // 3. Extracción de cláusulas por signos de puntuación, comas o conectores ("con", "y")
  const subClauses = trimmed
    .split(/(?:[;\n\r]|,\s*|\.\s+|\s+con\s+|\s+y\s+)/i)
    .map(c => c.trim().replace(LEADING_BULLET_RE, ""))
    .filter(c => c.length > 3);

  if (subClauses.length > 1) {
    const specs = subClauses.slice(1).map(c => c.charAt(0).toUpperCase() + c.slice(1));
    const rawSpecs = specs.map(s => `• ${s}`);
    const classifiedSpecs = classifyProductSpecs(rawSpecs);
    return {
      intro: stripSpecMarkdown(subClauses[0]),
      specs,
      rawSpecs,
      classifiedSpecs,
      specsCount: classifiedSpecs.filter(entry => entry.kind !== "section").length,
      hasSpecs: true,
      fullText: trimmed
    };
  }

  const fallbackSpecs = [
    trimmed,
    "Garantía oficial y soporte técnico directo en mostrador MeltyDeays (30 días)",
    "Retiro inmediato con verificación presencial de funcionamiento"
  ];
  const classifiedSpecs = classifyProductSpecs(fallbackSpecs.map(s => `• ${s}`));
  return {
    intro: stripSpecMarkdown(trimmed),
    specs: fallbackSpecs,
    rawSpecs: fallbackSpecs,
    classifiedSpecs,
    specsCount: fallbackSpecs.length,
    hasSpecs: true,
    fullText: trimmed
  };
}

/* Model: Recompensa / Producto del Catálogo */
export class RewardModel {
  constructor(data = {}) {
    this.id = data.id || data.reward_id || "";
    this.title = data.title || "";
    const hasExplicitPrice = (Number(data.priceUsd) > 0 || Number(data.price_usd) > 0);
    const isExplicitlyActive = data.status === "ACTIVE" || data.status === "SOLD_OUT";
    let rawType = data.rewardType || data.reward_type || (hasExplicitPrice ? "PARTIAL_DISCOUNT" : "FREE_REWARD");
    if (isExplicitlyActive && rawType === "INCOMING") {
      rawType = hasExplicitPrice ? "PARTIAL_DISCOUNT" : "FREE_REWARD";
    }
    const isIncomingData = Boolean(data.isIncoming || data.is_incoming || data.status === "INCOMING" || (!isExplicitlyActive && rawType === "INCOMING"));
    const rawComboData = data.comboData || data.combo_data || null;
    const rawComboItems = rawComboData
      ? (Array.isArray(rawComboData.items)
        ? rawComboData.items
        : (rawComboData.itemA && rawComboData.itemB ? [rawComboData.itemA, rawComboData.itemB] : []))
      : [];
    const hasValidComboData = rawComboItems.length >= 2 && !data.dissolvedFromCombo && !data.dissolved_from_combo;
    if (!isIncomingData && hasValidComboData && rawType !== "COMBO") {
      rawType = "COMBO";
    }

    const parseNum = (val, fallback = 0) => {
      const n = Number(val);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };

    if (isIncomingData) {
      this.rewardType = "INCOMING";
      this.priceUsd = parseNum(data.priceUsd !== undefined ? data.priceUsd : data.price_usd, 0);
      this.maxDiscountPct = 0;
      this.maxDiscountUsd = 0;
      this.cashToPayUsd = this.priceUsd;
    } else if (rawType === "COMBO") {
      this.rewardType = "COMBO";
      this.priceUsd = parseNum(data.priceUsd !== undefined ? data.priceUsd : data.price_usd, 0);
      this.maxDiscountPct = parseNum(data.maxDiscountPct !== undefined ? data.maxDiscountPct : data.max_discount_pct, 0);
      this.maxDiscountUsd = parseNum(data.maxDiscountUsd !== undefined ? data.maxDiscountUsd : data.max_discount_usd, 0);
      const rawCash = data.cashToPayUsd !== undefined ? data.cashToPayUsd : data.cash_to_pay_usd;
      const fallbackCash = Math.max(0, Number((this.priceUsd - this.maxDiscountUsd).toFixed(2)));
      this.cashToPayUsd = parseNum(rawCash, fallbackCash);
    } else if (rawType === "PARTIAL_DISCOUNT") {
      this.rewardType = "PARTIAL_DISCOUNT";
      this.priceUsd = parseNum(data.priceUsd !== undefined ? data.priceUsd : data.price_usd, 0);
      this.maxDiscountPct = parseNum(data.maxDiscountPct !== undefined ? data.maxDiscountPct : data.max_discount_pct, 0);
      this.maxDiscountUsd = parseNum(data.maxDiscountUsd !== undefined ? data.maxDiscountUsd : data.max_discount_usd, 0);
      this.cashToPayUsd = parseNum(data.cashToPayUsd !== undefined ? data.cashToPayUsd : data.cash_to_pay_usd, this.priceUsd);
    } else {
      this.rewardType = "FREE_REWARD";
      this.priceUsd = 0;
      this.maxDiscountPct = 0;
      this.maxDiscountUsd = 0;
      this.cashToPayUsd = 0;
    }

    this.pointsCost = parseNum(data.pointsCost !== undefined ? data.pointsCost : (data.points_cost !== undefined ? data.points_cost : 0), 0);
    this.stock = parseNum(data.stock != null ? data.stock : 0, 0);
    this.initialStock = Number(data.initialStock || data.initial_stock || this.stock || 1);
    this.isUnique = Boolean(data.isUnique || data.is_unique || (this.initialStock === 1));

    this.facebookListingId = data.facebookListingId || data.facebook_listing_id || data.listingId || "";
    this.fbListingId = this.facebookListingId;

    // Invariante de auto-reparación aritmética para hardware de alto valor y descuentos
    const ACCESSORY_TITLE_REGEX = /(auricular|audifono|audífono|headset|earphone|headphone|earbuds|mouse|raton|ratón|teclado|keyboard|pad|alfombrilla|fan|soplador|aspiradora|turbina|cable|adaptador|cargador|charger|funda|case|stand|soporte|mando|control|gamepad|grip|powerbank|power\s*bank|bateria|batería|repetidor|extender|hub|dock|limpiador|protector|mica|vidrio)/i;
    const HIGH_END_HARDWARE_REGEX = /(laptop|computadora|notebook|predator|helios|rtx\s*\d+|gtx\s*\d+|radeon|intel\s*(core\s*)?ultra|core\s*i[79]|ryzen\s*[79]|macbook|torre\s*gamer|pc\s*gamer)/i;
    const isAccessory = ACCESSORY_TITLE_REGEX.test(this.title || "");
    const isHighEnd = !isAccessory && HIGH_END_HARDWARE_REGEX.test(this.title || "");

    // Caso 1: Hardware de alto valor con precio < 250 debido a división errónea de moneda (excluyendo paquetes COMBO y accesorios)
    if (this.rewardType !== "COMBO" && isHighEnd && this.priceUsd > 0 && this.priceUsd < 250) {
      const rawNio = Number(data.priceNio || data.price_nio || 0);
      if (rawNio >= 250) {
        this.priceUsd = rawNio >= 5000 ? Math.round(rawNio / 37.0) : rawNio;
      }
    }

    // Caso 2: En PARTIAL_DISCOUNT, la suma de cashToPayUsd + maxDiscountUsd no puede superar priceUsd
    if (this.rewardType === "PARTIAL_DISCOUNT") {
      const sumBreakdown = Number(((this.cashToPayUsd || 0) + (this.maxDiscountUsd || 0)).toFixed(2));
      if ((!this.priceUsd || this.priceUsd <= 0) && sumBreakdown > 0) {
        this.priceUsd = sumBreakdown;
      }
      if (this.priceUsd > 0) {
        if (this.maxDiscountPct > 0) {
          if (!this.maxDiscountUsd || this.maxDiscountUsd <= 0 || Math.abs((this.maxDiscountUsd + this.cashToPayUsd) - this.priceUsd) > 0.05) {
            this.maxDiscountUsd = Number((this.priceUsd * (this.maxDiscountPct / 100)).toFixed(2));
            this.cashToPayUsd = Number((this.priceUsd - this.maxDiscountUsd).toFixed(2));
          }
          // Invariante oficial MeltyDeays The Wired Club: 1 USD de descuento = 50 WP (1 WP = $0.02 USD = C$ 0.74 NIO)
          const expectedCapPts = Math.max(10, Math.round(this.maxDiscountUsd * 50));
          if (this.pointsCost <= 0 || this.pointsCost < Math.round(this.maxDiscountUsd * 40) || this.pointsCost > Math.round(this.maxDiscountUsd * 60)) {
            this.pointsCost = expectedCapPts;
          }
        } else {
          // Precio plano sin descuento inicial de puntos
          this.maxDiscountPct = 0;
          this.maxDiscountUsd = 0;
          this.cashToPayUsd = this.priceUsd;
          this.pointsCost = 0;
        }
      }
    }

    this.priceNio = Number(data.priceNio || data.price_nio || roundToCleanNio(this.priceUsd * 37.0));

    this.comboData = data.comboData || data.combo_data || null;
    if (this.comboData && !Array.isArray(this.comboData.items)) {
      if (this.comboData.itemA && this.comboData.itemB) {
        this.comboData.items = [this.comboData.itemA, this.comboData.itemB];
      }
    }
    this.dissolvedFromCombo = data.dissolvedFromCombo || data.dissolved_from_combo || null;

    this.isIncomingFlag = isIncomingData;
    this.estimatedArrival = data.estimatedArrival || data.estimated_arrival || null;
    this.presaleDiscountType = data.presaleDiscountType || data.presale_discount_type || "PERCENTAGE";
    this.presaleDiscountValue = parseNum(data.presaleDiscountValue ?? data.presale_discount_value ?? 0, 0);

    let calcDiscUsd = 0;
    if (this.presaleDiscountType === "PERCENTAGE") {
      calcDiscUsd = Number((this.priceUsd * (this.presaleDiscountValue / 100)).toFixed(2));
    } else {
      calcDiscUsd = Math.min(this.priceUsd, Number(this.presaleDiscountValue.toFixed(2)));
    }
    this.presaleDiscountUsd = parseNum(data.presaleDiscountUsd ?? data.presale_discount_usd ?? calcDiscUsd, calcDiscUsd);
    const calcPresalePrice = Math.max(0, Number((this.priceUsd - this.presaleDiscountUsd).toFixed(2)));
    this.presalePriceUsd = parseNum(data.presalePriceUsd ?? data.presale_price_usd ?? calcPresalePrice, calcPresalePrice);

    if (isIncomingData) {
      const basePresale = this.presalePriceUsd;
      if (this.pointsCost > 0) {
        this.maxDiscountUsd = Math.min(basePresale, Number((this.pointsCost / 50).toFixed(2)));
        this.cashToPayUsd = Math.max(0, Number((basePresale - this.maxDiscountUsd).toFixed(2)));
        this.maxDiscountPct = basePresale > 0 ? Math.round((this.maxDiscountUsd / basePresale) * 100) : 0;
      } else {
        this.maxDiscountUsd = 0;
        this.maxDiscountPct = 0;
        this.cashToPayUsd = basePresale;
      }
    }

    const isDraftInput = Boolean(data.isDraft || data.is_draft || data.status === "PENDING_APPROVAL" || data.status === "PENDING_IMAGE");
    if (isIncomingData && data.status !== "SOLD_OUT" && !isDraftInput) {
      this.status = "INCOMING";
    } else {
      this.status = data.status || (this.stock > 0 ? "ACTIVE" : "SOLD_OUT");
      if (this.status === "SOLD_OUT" && this.stock > 0) this.status = "ACTIVE";
    }
    this.soldOutAt = (this.status === "ACTIVE" || this.status === "INCOMING") ? null : (data.soldOutAt || data.sold_out_at || (this.stock === 0 ? new Date().toISOString() : null));
    this.soldOutReason = data.soldOutReason || data.sold_out_reason || "";

    // Soporte multi-imagen con retrocompatibilidad
    let imgs = [];
    if (Array.isArray(data.images)) {
      imgs = data.images.filter(x => typeof x === "string" && x.trim());
    } else if (Array.isArray(data.image_urls)) {
      imgs = data.image_urls.filter(x => typeof x === "string" && x.trim());
    } else if (typeof data.images === "string" && data.images.trim()) {
      imgs = [data.images.trim()];
    }
    const singleUrl = (data.imageUrl || data.image_url || "").trim();
    if (imgs.length === 0 && singleUrl) {
      imgs = [singleUrl];
    }

    // Invariante de resiliencia de imagen: Priorizar fotos locales/seguras en la portada sin descartar fotos originales
    if (imgs.length > 1) {
      const safeIdx = imgs.findIndex(img => img && (img.startsWith("data:image") || img.startsWith("blob:") || (!img.includes("fbcdn.net") && !img.includes("scontent."))));
      if (safeIdx > 0) {
        const [safeItem] = imgs.splice(safeIdx, 1);
        imgs.unshift(safeItem);
      }
    }

    this.images = imgs;
    this.imageUrl = imgs[0] || singleUrl || "";

    this.description = data.description || "";
    this.rawDescription = data.rawDescription || data.raw_description || data.description || "";
    const rawTags = Array.isArray(data.seoTags)
      ? data.seoTags
      : (Array.isArray(data.seo_tags)
        ? data.seo_tags
        : (Array.isArray(data.tags)
          ? data.tags
          : (typeof data.seoTags === "string" ? data.seoTags.split(",") : (typeof data.tags === "string" ? data.tags.split(",") : []))));
    this.seoTags = rawTags
      .map(t => String(t || "").toLowerCase().trim())
      .filter(Boolean)
      .filter((t, idx, arr) => arr.indexOf(t) === idx)
      .slice(0, 20);
    this.tags = [...this.seoTags];
    const rawExtras = Array.isArray(data.extrasList)
      ? data.extrasList
      : (Array.isArray(data.extras_list) ? data.extras_list : []);
    this.extrasList = [];
    for (const rawExtra of rawExtras) {
      const cleanExtra = String(rawExtra || "").trim().replace(/\.+$/g, "").trim();
      if (!cleanExtra) continue;
      const dupIdx = this.extrasList.findIndex(prev => arePackageEntriesEquivalent(prev, cleanExtra));
      if (dupIdx >= 0) {
        if (scorePackageEntryText(cleanExtra) > scorePackageEntryText(this.extrasList[dupIdx])) {
          this.extrasList[dupIdx] = cleanExtra;
        }
        continue;
      }
      this.extrasList.push(cleanExtra);
      if (this.extrasList.length >= 25) break;
    }
    this.category = data.category || "Gaming Hardware";
    this.isDraft = Boolean(data.isDraft || data.is_draft || false);
    this.hasSelectedMold = Boolean(data.hasSelectedMold || data.has_selected_mold || false);
    this.brand = data.brand || "";
    this.detectedBrand = data.detectedBrand || data.detected_brand || "";
    this.variant = data.variant || "";
    this.brandVerified = data.brandVerified !== undefined ? Boolean(data.brandVerified) : (data.brand_verified !== undefined ? Boolean(data.brand_verified) : false);
    this.draftSource = data.draftSource || data.draft_source || "";
    this.sourceUrl = data.sourceUrl || data.source_url || "";
    this.sourcePriceUsd = parseNum(data.sourcePriceUsd ?? data.source_price_usd, 0);
    this.sourcePriceNio = parseNum(data.sourcePriceNio ?? data.source_price_nio, 0);
    this.purchasePriceUsd = parseNum(data.purchasePriceUsd ?? data.purchase_price_usd, 0);
    this.syncSource = data.syncSource || data.sync_source || "";
    this.updatedAt = data.updatedAt || data.updated_at || new Date().toISOString();
  }

  getImages() {
    if (Array.isArray(this.images) && this.images.length > 0) {
      return this.images;
    }
    if (this.isCombo()) {
      const comboImgs = this.getComboItems().map(it => it.imageUrl).filter(Boolean);
      if (comboImgs.length > 0) return comboImgs;
    }
    if (this.imageUrl) {
      return [this.imageUrl];
    }
    return [];
  }

  isCombo() {
    return this.rewardType === "COMBO" && this.getComboItems().length >= 2;
  }

  getComboItems() {
    if (this.rewardType !== "COMBO" || !this.comboData) return [];
    if (Array.isArray(this.comboData.items) && this.comboData.items.length > 0) {
      return this.comboData.items;
    }
    if (this.comboData.itemA && this.comboData.itemB) {
      return [this.comboData.itemA, this.comboData.itemB];
    }
    return [];
  }

  getComboSavings() {
    const items = this.getComboItems();
    if (items.length < 2) return { sumUsd: 0, savingsUsd: 0, savingsPct: 0 };
    const sumUsd = Number(items.reduce((acc, it) => {
      const p = Number(it?.priceUsd);
      return acc + (Number.isFinite(p) ? p : 0);
    }, 0).toFixed(2));
    const rawComboPrice = Number(this.priceUsd);
    const comboPrice = Number.isFinite(rawComboPrice) ? rawComboPrice : 0;
    const savingsUsd = Math.max(0, Number((sumUsd - comboPrice).toFixed(2)));
    const savingsPct = sumUsd > 0 ? Math.round((savingsUsd / sumUsd) * 100) : 0;
    return { sumUsd, savingsUsd, savingsPct };
  }

  getParsedDescription() {
    return parseProductDescription(this.description);
  }

  isIncoming() {
    if (this.status !== "INCOMING" && !this.isIncomingFlag) return false;
    return !this.isIncomingExpired();
  }

  isIncomingExpired() {
    if (!this.estimatedArrival) return false;
    return new Date() >= new Date(this.estimatedArrival);
  }

  getRemainingArrivalMs() {
    if (!this.estimatedArrival) return 0;
    return Math.max(0, new Date(this.estimatedArrival).getTime() - Date.now());
  }

  checkIncomingTransition() {
    if ((this.status === "INCOMING" || this.isIncomingFlag || this.rewardType === "INCOMING") && this.isIncomingExpired()) {
      this.status = "ACTIVE";
      this.isIncomingFlag = false;
      this.rewardType = "PARTIAL_DISCOUNT";
      this.cashToPayUsd = this.priceUsd;
      this.maxDiscountPct = 0;
      this.maxDiscountUsd = 0;
      this.pointsCost = 0;
      this.updatedAt = new Date().toISOString();
      return true;
    }
    return false;
  }

  isAvailable() {
    if (this.isDraft || this.status === "PENDING_APPROVAL" || this.status === "PENDING_IMAGE") return false;
    if (this.status === "INCOMING" || this.isIncoming()) return false;
    return this.stock > 0 && this.status !== "SOLD_OUT";
  }

  isSoldOut() {
    if (this.status === "INCOMING" || this.isIncoming()) return false;
    return this.stock <= 0 || this.status === "SOLD_OUT";
  }

  // Comprueba si debe ser visible en el catálogo de clientes:
  // Si es preventa en camino, siempre es visible.
  // Si está en espera de aprobación o imagen real, no se muestra a clientes
  isVisibleToCustomer() {
    if (this.isDraft || this.status === "PENDING_APPROVAL" || this.status === "PENDING_IMAGE") {
      return false;
    }
    if (this.isIncoming()) {
      return true;
    }
    if (this.stock > 0 && this.status !== "SOLD_OUT") {
      return true;
    }
    if (!this.soldOutAt) {
      return true;
    }
    const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
    const elapsed = Date.now() - new Date(this.soldOutAt).getTime();
    return elapsed < TWELVE_HOURS_MS;
  }

  isPartialDiscount() {
    return this.rewardType === "PARTIAL_DISCOUNT" || (!this.isIncoming() && this.rewardType !== "COMBO" && this.priceUsd > 0);
  }

  decrementStock(qty = 1) {
    if (this.stock <= 0) throw new Error("Producto sin stock disponible");
    const dec = Number(qty) || 1;
    this.stock = Math.max(0, this.stock - dec);
    if (this.stock === 0) {
      this.status = "SOLD_OUT";
      if (!this.soldOutAt) {
        this.soldOutAt = new Date().toISOString();
      }
    }
    this.updatedAt = new Date().toISOString();
  }

  markAsSoldOut(reason = "VENTA_EXTERNA") {
    this.stock = 0;
    this.status = "SOLD_OUT";
    this.soldOutAt = new Date().toISOString();
    this.soldOutReason = reason;
    this.updatedAt = new Date().toISOString();
  }

  restock(qty = 1) {
    const add = Number(qty) || 1;
    this.stock = Math.max(0, this.stock + add);
    if (this.stock > 0) {
      this.status = "ACTIVE";
      this.soldOutAt = null;
      this.soldOutReason = "";
    }
    this.updatedAt = new Date().toISOString();
  }

  incrementStock(qty = 1) {
    this.restock(qty);
  }

  toJSON() {
    return {
      id: this.id,
      reward_id: this.id,
      title: this.title,
      reward_type: this.rewardType,
      rewardType: this.rewardType,
      price_usd: this.priceUsd,
      priceUsd: this.priceUsd,
      price_nio: this.priceNio,
      priceNio: this.priceNio,
      max_discount_pct: this.maxDiscountPct,
      maxDiscountPct: this.maxDiscountPct,
      max_discount_usd: this.maxDiscountUsd,
      maxDiscountUsd: this.maxDiscountUsd,
      cash_to_pay_usd: this.cashToPayUsd,
      cashToPayUsd: this.cashToPayUsd,
      points_cost: this.pointsCost,
      pointsCost: this.pointsCost,
      stock: this.stock,
      initial_stock: this.initialStock,
      initialStock: this.initialStock,
      is_unique: this.isUnique,
      isUnique: this.isUnique,
      status: this.status,
      is_incoming: this.isIncoming(),
      isIncoming: this.isIncoming(),
      estimated_arrival: this.estimatedArrival,
      estimatedArrival: this.estimatedArrival,
      presale_discount_type: this.presaleDiscountType,
      presaleDiscountType: this.presaleDiscountType,
      presale_discount_value: this.presaleDiscountValue,
      presaleDiscountValue: this.presaleDiscountValue,
      presale_discount_usd: this.presaleDiscountUsd,
      presaleDiscountUsd: this.presaleDiscountUsd,
      presale_price_usd: this.presalePriceUsd,
      presalePriceUsd: this.presalePriceUsd,
      sold_out_at: this.soldOutAt,
      soldOutAt: this.soldOutAt,
      sold_out_reason: this.soldOutReason,
      image_url: this.imageUrl,
      imageUrl: this.imageUrl,
      images: this.images,
      combo_data: this.comboData,
      comboData: this.comboData,
      dissolved_from_combo: this.dissolvedFromCombo,
      dissolvedFromCombo: this.dissolvedFromCombo,
      description: this.description,
      raw_description: this.rawDescription,
      rawDescription: this.rawDescription,
      seoTags: this.seoTags,
      seo_tags: this.seoTags,
      tags: this.tags,
      extrasList: this.extrasList,
      extras_list: this.extrasList,
      category: this.category,
      facebookListingId: this.facebookListingId,
      facebook_listing_id: this.facebookListingId,
      isDraft: this.isDraft,
      is_draft: this.isDraft,
      hasSelectedMold: this.hasSelectedMold,
      has_selected_mold: this.hasSelectedMold,
      brand: this.brand,
      detectedBrand: this.detectedBrand,
      variant: this.variant,
      brandVerified: this.brandVerified,
      draftSource: this.draftSource,
      sourceUrl: this.sourceUrl,
      sourcePriceUsd: this.sourcePriceUsd,
      sourcePriceNio: this.sourcePriceNio,
      purchasePriceUsd: this.purchasePriceUsd,
      syncSource: this.syncSource,
      updated_at: this.updatedAt,
      updatedAt: this.updatedAt
    };
  }
}
