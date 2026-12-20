/* Vercel Serverless Function: Generación de Copy y Fichas Facebook Marketplace con Groq LLM */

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
  const title = String(safeBody.title || "");
  const description = String(safeBody.description || "");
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

  // MODO 1: Limpieza y estructuración técnica para Catálogo Web (Facebook / Tiendas -> Web)
  if (action === "clean-catalog-description") {
    const cleanInputTitle = title
      .replace(/([a-záéíóúñ0-9])(Almac[eé]n\s+local|Sin\s+cargos|Entrega\s+m[aá]s|Env[ií]o\s+gratis|Local\s+warehouse|Fastest\s+delivery|Free\s+shipping)/gi, "$1 $2")
      .replace(/sin\s+cargos?\s+por\s+importaci[oó]n|no\s+import\s+charges?|almac[eé]n\s+local|local\s+warehouse|entrega\s+m[aá]s\s+r[aá]pida\s*:?\s*\d*\s*d[ií]as?\s*h[aá]biles?|fastest\s+delivery\s*:?\s*\d*\s*business\s*days?|env[ií]o\s+(?:gratis|r[aá]pido)|free\s+shipping|oferta\s+rel[aá]mpago|m[aá]s\s+vendido|tienda\s+oficial\s+de\s+[^\s|•,]+/gi, " ")
      .replace(/\s*[-|–—]\s*(AliExpress|Temu|Amazon(\.[a-z.]+)?|eBay|SHEIN).*$/i, "")
      .replace(/\s{2,}/g, " ")
      .replace(/^[\s\-–—:|•,.;/]+|[\s\-–—:|•,.;/]+$/g, "")
      .trim() || title.trim();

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

      const officialMatch = `${title}\n${description}`.match(/(?:tienda\s+oficial\s+de|official\s+store\s+(?:of|by)|visita\s+la\s+tienda\s+de)\s+([A-Za-z0-9À-ÿ&+\-._]{2,30})/i);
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
      let base = cleanInputTitle.slice(0, 90).trim();
      if (fallbackBrand && !new RegExp(`\\b${fallbackBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(base)) {
        base = `${base} ${fallbackBrand}`.trim();
      }
      return base.slice(0, 110);
    })();

    const cleanRawLines = (description || "")
      .split(/\r?\n/)
      .map(l => l.replace(/^[•\-\*▸✓✔]\s*/, "").trim())
      .filter(l => l.length >= 5 && !isIrrelevantSpecLine(l) && !/(sin\s+cargos?\s+por\s+importaci[oó]n|almac[eé]n\s+local|env[ií]o\s+gratis|free\s+shipping|cupon|oferta\s+rel[aá]mpago|whatsapp|inbox)/i.test(l))
      .slice(0, 12);

    const fallbackBullets = cleanRawLines.length > 0
      ? cleanRawLines.map(l => (l.includes(":") ? `• ${l}` : `• Especificación: ${l}`)).join("\n")
      : `• Estado: Artículo original verificado físicamente en tienda\n• Garantía: Cobertura oficial MeltyDeays por 30 días`;

    const fallbackDesc = `${fallbackSuggestedTitle}${variant ? ` (${variant})` : ""} verificado para miembros The Wired Club.\n${fallbackBullets}`;

    if (GROQ_KEYS.length === 0 && OPENROUTER_KEYS.length === 0 && !OMNIROUTE_KEY) {
      return res.status(200).json({
        catalogDescription: fallbackDesc,
        suggestedTitle: fallbackSuggestedTitle,
        detectedBrand: fallbackBrand,
        researchUsed: false
      });
    }

    const researchTarget = buildProductResearchQuery(cleanInputTitle || title, fallbackBrand, variant);
    const researchNotes = researchTarget.query ? await researchProductSpecs(researchTarget) : "";
    const exactLabel = researchTarget.brand
      ? `${researchTarget.brand}${researchTarget.exactModel ? ` ${researchTarget.exactModel}` : ""}`.trim()
      : "";

    const specsInstruction = researchNotes
      ? `   - Siguientes líneas: Entre 8 y 12 viñetas técnicas de alto valor con el formato exacto "• Nombre del atributo: Detalle técnico" (ej. "• Joysticks: TMR Hall Effect", nunca uses la palabra literal "Categoría"), combinando las especificaciones extraídas y los datos verificados de la investigación web estrictamente para "${exactLabel}". NO mezcles características de modelos hermanos u otras variantes (por ejemplo, si el modelo es KP20, NO atribuyas funciones exclusivas de KP40 ni viceversa).`
      : `   - Siguientes líneas: Viñetas técnicas claras y bien redactadas en español con el formato exacto "• Nombre del atributo: Detalle técnico" (nunca escribas la palabra literal "Categoría"), utilizando ÚNICAMENTE los datos reales extraídos de la publicación (producto genérico o sin coincidencia exacta verificada).`;

    const cleanSystemPrompt = `Eres el catalogador técnico oficial de "MeltyDeays · The Wired Club".
Tu tarea es normalizar productos de cualquier categoría (gaming, audio, energía/cargadores, redes, belleza, hogar, accesorios, herramientas) para nuestro catálogo web en español.

DEVUELVE ÚNICAMENTE UN OBJETO JSON VÁLIDO con estas 3 claves exactas:
1. "suggestedTitle": Título comercial, conciso y profesional en español (máx. 80 caracteres) que incluya la marca real si existe (ej: "Mando Inalámbrico BEITONG KP20"). PROHIBIDO incluir badges de envío, importación, almacén local, días hábiles o promociones.
2. "detectedBrand": Marca oficial real del producto (ej: "BEITONG"). Si no aparece LITERAL en los datos enviados, devuelve "" (PROHIBIDO inventar o adivinar marcas; nunca devuelvas "Temu", "AliExpress", "Shop123" ni vendedores genéricos).
3. "catalogDescription": Ficha técnica en español con la siguiente estructura exacta:
   - Primera línea: Resumen breve, profesional y atractivo del producto.
${specsInstruction}
   - Prioriza siempre cubrir detalles técnicos clave de la categoría que las publicaciones suelen omitir cuando estén confirmados:
     • Mandos/Gamepads: joysticks (Hall Effect/TMR/ALPS), tipo de botones y cruceta (mecánicos/membrana/táctiles), gatillos y bloqueo físico (trigger locks), botones traseros programables (ej. 2 botones traseros) y soporte de macros/mapeo, tasa de sondeo (Hz), batería (mAh), estado real de base de carga/accesorios según variante (si ni "Variante seleccionada" ni "Título crudo"/"Especificaciones y texto extraído" mencionan explícitamente "con base", "with dock", "charging dock", "torre de carga" o "bundle", NO afirmes que incluye base/torre de carga; indica "Compatible con base de carga (opcional / según variante)"), giroscopio, conectividad y compatibilidad.
     • Audio: drivers, cancelación ANC/ENC, códecs, versión Bluetooth/multipunto, autonomía/carga rápida, resistencia IPX.
     • Cargadores/Energía: tecnología GaN, potencia total y por puerto (W), protocolos (PD/PPS/QC), protecciones, compatibilidad.
     • Redes/Belleza/Hogar/Herramientas: estándar/tecnología principal, potencia/niveles/pulsos/RPM, capacidad/voltaje/batería, cabezales/accesorios y compatibilidad.

REGLAS ESTRICTAS:
- PROHIBIDO inventar marcas, cifras, capacidades, watts, mAh, accesorios (como afirmar "incluye base/torre de carga" cuando la variante/título/texto extraído no indica "con base", "with dock", "charging dock", "torre de carga" o "bundle") o mezclar modelos distintos que no estén en los datos extraídos ni confirmados en la investigación web del modelo exacto.
- PROHIBIDO incluir: "Origen", "País de origen", "Lugar de origen", "Procedencia", "Guangdong", "China", "ID del artículo", "Item ID", "Químico de alta preocupación", "Certificación", precios, monedas ($/C$/USD/NIO), teléfonos, enlaces, WhatsApp, lugares de entrega, "Sin cargos por importación", "Almacén local", "Entrega más rápida", "Envío gratis", cupones, ofertas relámpago o reseñas.`;

    const userContext = [
      `Título crudo: ${cleanInputTitle || title}`,
      category ? `Categoría reportada: ${category}` : "",
      brand ? `Marca detectada en tienda: ${brand}` : "",
      variant ? `Variante seleccionada: ${variant}` : "",
      `Especificaciones y texto extraído:\n${description || cleanInputTitle || title}`,
      researchNotes ? `Información técnica investigada en la web para referencia (únicamente usar datos verificados del modelo exacto ${exactLabel}):\n${researchNotes}` : ""
    ].filter(Boolean).join("\n");

    const aiRes = await callAiCascade({
      temperature: 0.2,
      maxTokens: 1500,
      expectJson: true,
      messages: [
        { role: "system", content: cleanSystemPrompt },
        { role: "user", content: userContext }
      ]
    });

    if (aiRes?.parsed && typeof aiRes.parsed.catalogDescription === "string" && aiRes.parsed.catalogDescription.trim().length > 20) {
      const sourceTextLower = `${brand} ${title} ${description}`.toLowerCase();
      const rawAiBrand = String(aiRes.parsed.detectedBrand || "").trim();
      const aiBrandInSource = rawAiBrand.length >= 2 && sourceTextLower.includes(rawAiBrand.toLowerCase());
      const aiBrand = aiBrandInSource ? rawAiBrand : fallbackBrand;
      const safeBrand = /^(?:temu|aliexpress|amazon|ebay|shein|shop\d+|store\d+)$/i.test(aiBrand) ? fallbackBrand : aiBrand;
      let aiTitle = String(aiRes.parsed.suggestedTitle || fallbackSuggestedTitle).trim().slice(0, 120);
      // Evitar marcas alucinadas (ej. "PANCERKA") que no existen en el texto real del producto
      if (!aiBrandInSource && rawAiBrand.length >= 3 && !/^(?:temu|aliexpress|amazon|ebay|shein)$/i.test(rawAiBrand)) {
        const escapedHallu = rawAiBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        aiTitle = aiTitle.replace(new RegExp(`\\b${escapedHallu}\\b`, "gi"), "").replace(/\s{2,}/g, " ").trim();
      }
      if (fallbackBrand && !new RegExp(`\\b${fallbackBrand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(aiTitle)) {
        aiTitle = `${aiTitle} ${fallbackBrand}`.trim().slice(0, 120);
      }
      const cleanedCatalogDesc = stripIrrelevantSpecLines(aiRes.parsed.catalogDescription.trim());
      return res.status(200).json({
        catalogDescription: cleanedCatalogDesc || fallbackDesc,
        suggestedTitle: aiTitle || fallbackSuggestedTitle,
        detectedBrand: safeBrand,
        aiProvider: aiRes.provider,
        aiModel: aiRes.model,
        researchUsed: Boolean(researchNotes)
      });
    }

    return res.status(200).json({
      catalogDescription: fallbackDesc,
      suggestedTitle: fallbackSuggestedTitle,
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
      return res.status(200).json({ combinedDescription: fallbackCombined, suggestedComboTitle: fallbackComboTitle });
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
        combinedDescription: aiRes.content,
        suggestedComboTitle: fallbackComboTitle,
        aiProvider: aiRes.provider,
        aiModel: aiRes.model
      });
    }

    return res.status(200).json({ combinedDescription: fallbackCombined, suggestedComboTitle: fallbackComboTitle });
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

    return `✨ ${prodTitle}

⚡ CARACTERÍSTICAS PRINCIPALES:
${featureBullets}

🛡️ GARANTÍA & RESPALDO:
• Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
• Visita https://meltydeays-wired-club.vercel.app · Bono de Bienvenida: $5 USD en puntos (250 WP) al registrarte desde tu celular.
• Escanea el código QR en la última fotografía de esta publicación para ingresar directo a la tienda web.

📲 PEDIDOS Y ATENCIÓN DIRECTA:
• WhatsApp / Teléfono: 5843-8412
• 📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses`;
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
      const key = clean.replace(EMOJI_START_RE, "").toLowerCase().trim();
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
