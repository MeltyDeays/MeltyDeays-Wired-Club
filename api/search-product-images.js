/* Vercel Serverless Function: Búsqueda de Fotos de Estudio en la Web y Proxy Seguro */

const PLACEHOLDER_IMG_REGEX = /(brak[-_]?zdj|no[-_]?image|placeholder|sin[-_]?foto|image[-_]?not[-_]?found|default[-_]?image|not[-_]?available|sin[-_]?imagen|missing[-_]?image|preview[-_]?unavailable|no[-_]?photo|brakfoto)/i;
const MAX_PROXY_IMAGE_BYTES = 8 * 1024 * 1024;
const EXCLUDED_RESULT_DOMAINS = /paultan|motor1|theautopian|cargurus|caranddriver|autoblog|wallpaper|gettyimages|discoverwalks|tripadvisor|wikipedia|shutterstock|istockphoto|alamy|dreamstime|123rf|depositphotos|vecteezy|zillow|realtor|airbnb|booking|pinterest|tiktok|instagram|youtube|linkedin/i;
const ABSURD_RESULT_TERMS = /\b(cooper|bmw|yamaha|honda|toyota|nissan|ford|chevrolet|sedan|suv|motocicleta|motorcycle|real\s*estate|bienes\s*ra[ií]ces|apartamento|hotel|turismo|paris|tour|meme|cartoon|clipart|watermark|stock\s*photo)\b/i;

export function sanitizeVisualSearchQuery(rawQuery = "") {
  let q = String(rawQuery || "").replace(/\s+/g, " ").trim();
  if (!q) return "";
  // Separar badges pegados sin espacio
  q = q.replace(/([a-záéíóúñ0-9])(Almac[eé]n\s+local|Sin\s+cargos|Entrega\s+m[aá]s|Env[ií]o\s+gratis|Local\s+warehouse|Fastest\s+delivery|Free\s+shipping)/gi, "$1 $2");
  q = q
    .replace(/C\$\s*\d+([.,]\d+)?/gi, " ")
    .replace(/\$\s*\d+([.,]\d+)?/gi, " ")
    .replace(/sin\s+cargos?\s+por\s+importaci[oó]n/gi, " ")
    .replace(/no\s+import\s+charges?/gi, " ")
    .replace(/import\s+charges?\s*(?:included|free)?/gi, " ")
    .replace(/almac[eé]n\s+local/gi, " ")
    .replace(/local\s+warehouse/gi, " ")
    .replace(/entrega\s+m[aá]s\s+r[aá]pida\s*:?\s*\d*\s*d[ií]as?\s*h[aá]biles?/gi, " ")
    .replace(/fastest\s+delivery\s*:?\s*\d*\s*business\s*days?/gi, " ")
    .replace(/entrega\s+(?:r[aá]pida|gratis|estimada)\s*:?\s*[^|•\n]{0,35}/gi, " ")
    .replace(/env[ií]o\s+(?:gratis|gratuito|r[aá]pido)/gi, " ")
    .replace(/free\s+shipping/gi, " ")
    .replace(/oferta\s+rel[aá]mpago|flash\s+deal|m[aá]s\s+vendido|best\s+seller|#\s*1\s+en\s+[^\s|•]{2,30}|solo\s+quedan?\s+\d+/gi, " ")
    .replace(/tienda\s+oficial\s+de\s+|official\s+store|visita\s+la\s+tienda\s+de/gi, " ")
    .replace(/\b(Temu|AliExpress|Amazon|eBay|SHEIN|Wish)\b/gi, " ")
    .replace(/\b(Juigalpa|Chontales|Managua|Metrocentro|Galerias|Esteli|Matagalpa|Leon|Masaya)\b/gi, " ")
    .replace(/\b(nuevo en caja|en caja|sellado|ganga|oferta|inbox|negociable|whatsapp|contacto)\b/gi, " ")
    .replace(/[^\w\s\-\.\+áéíóúÁÉÍÓÚñÑ]/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—.+]+|[\s\-–—.+]+$/g, "")
    .trim();

  const words = q.split(/\s+/).filter(Boolean);
  return words.slice(0, 10).join(" ").trim();
}

export function isRelevantVisualSearchResult(item, cleanQuery = "") {
  if (!item || !item.imageUrl) return false;
  const url = String(item.imageUrl || "");
  const title = String(item.title || "");
  let domain = String(item.source || "");
  if (!domain) {
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch {}
  }
  if (PLACEHOLDER_IMG_REGEX.test(url) || PLACEHOLDER_IMG_REGEX.test(title)) return false;
  if (EXCLUDED_RESULT_DOMAINS.test(domain) || EXCLUDED_RESULT_DOMAINS.test(url)) return false;
  if (ABSURD_RESULT_TERMS.test(title)) return false;

  const normalizeTokens = (txt) => String(txt || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(w => w.length >= 3 && !/^(con|para|por|las|los|una|uno|del|que|the|and|for|with|from|en|de|la|el|y|in|on|studio|product|box|kit|official|model|version)$/.test(w));

  const qTokens = normalizeTokens(cleanQuery);
  if (qTokens.length < 2) return true;

  const haystack = `${title} ${url}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const hasDirectMatch = qTokens.some(tok => haystack.includes(tok));
  if (hasDirectMatch) return true;

  const qLow = cleanQuery.toLowerCase();
  if (/soplador|fan|turb|ventilador|jet|violent/i.test(qLow) && /(fan|blower|jet|vacuum|turb|duster|soplador|ventilador)/i.test(haystack)) return true;
  if (/mando|control|gamesir|gamepad|joystick/i.test(qLow) && /(controller|gamepad|joystick|switch|mando|control|wireless)/i.test(haystack)) return true;

  return false;
}

function isSafePublicHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = (u.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return false;
    }
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (a === 10 || a === 127 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
    }
    if (/^(fc|fd|fe80):/i.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const isPost = req.method === "POST";
    let body = {};
    if (isPost) {
      if (typeof req.body === "string") {
        try {
          body = req.body.trim() ? JSON.parse(req.body) : {};
        } catch {
          return res.status(400).json({ error: "JSON inválido en el cuerpo de la petición" });
        }
      } else if (req.body && typeof req.body === "object") {
        body = req.body;
      }
    }
    const queryParams = req.query || {};

    const action = body.action || queryParams.action || "search";
    const proxyUrl = body.url || queryParams.url || queryParams.proxyUrl;

    // MODO 1: Proxy de Imagen a DataURL (Evita bloqueo CORS, Tainted Canvas y rescata placeholders muertos)
    if (action === "proxy-base64" || proxyUrl) {
      const targetUrl = String(proxyUrl || body.url || "").trim();
      const fallbackUrl = body.fallbackUrl || queryParams.fallbackUrl;

      if (!isSafePublicHttpUrl(targetUrl)) {
        return res.status(400).json({ error: "URL inválida o no permitida para proxy" });
      }

      async function fetchBufferWithValidation(url) {
        if (!isSafePublicHttpUrl(url)) return null;
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        const timeout = controller ? setTimeout(() => controller.abort(), 7000) : null;
        try {
          const imgRes = await fetch(url, {
            ...(controller ? { signal: controller.signal } : {}),
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
              "Referer": "https://www.google.com/",
              "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8"
            }
          });
          if (!imgRes.ok) return null;
          if (imgRes.url && !isSafePublicHttpUrl(imgRes.url)) return null;

          const cType = (imgRes.headers.get("content-type") || "image/jpeg").toLowerCase();
          if (cType.includes("text/html") || cType.includes("application/json")) return null;
          if (!cType.startsWith("image/") && !cType.includes("application/octet-stream")) return null;

          const buf = Buffer.from(await imgRes.arrayBuffer());
          if (buf.length < 200 || buf.length > MAX_PROXY_IMAGE_BYTES) return null;

          // Detectar placeholder de ecsmedia.pl (7273 bytes GIF 'brak zdjęcia') y similares
          if (buf.length === 7273 && cType.includes("gif")) return null;
          if (url.includes("ecsmedia.pl") && cType.includes("gif") && !url.toLowerCase().endsWith(".gif")) return null;

          return { buffer: buf, contentType: cType };
        } catch {
          return null;
        } finally {
          if (timeout) clearTimeout(timeout);
        }
      }

      // 1. Intento primario con targetUrl
      let imgData = await fetchBufferWithValidation(targetUrl);

      // 2. Si falló o resultó ser un placeholder, recurrir a fallbackUrl en alta resolución
      if (!imgData && fallbackUrl && fallbackUrl.startsWith("http") && fallbackUrl !== targetUrl) {
        let optFallback = fallbackUrl;
        if (fallbackUrl.includes("bing.net/th")) {
          try {
            const u = new URL(fallbackUrl);
            u.searchParams.set("w", "800");
            u.searchParams.set("h", "800");
            u.searchParams.set("c", "7");
            u.searchParams.set("rs", "1");
            optFallback = u.toString();
          } catch {}
        }
        imgData = await fetchBufferWithValidation(optFallback);
        if (!imgData && optFallback !== fallbackUrl) {
          imgData = await fetchBufferWithValidation(fallbackUrl);
        }
      }

      if (!imgData) {
        return res.status(422).json({ error: "No se pudo descargar una imagen válida ni desde la URL ni desde su respaldo" });
      }

      const base64 = imgData.buffer.toString("base64");
      const dataUrl = `data:${imgData.contentType};base64,${base64}`;

      return res.status(200).json({ success: true, dataUrl });
    }

    // MODO 2: Búsqueda de Fotos de Estudio en la Web (Bing + DuckDuckGo)
    const rawQuery = String(body.query || queryParams.q || "");
    if (!rawQuery.trim()) {
      return res.status(400).json({ error: "Parámetro 'query' o 'q' requerido" });
    }

    // Limpieza de términos de ruido preservando caracteres en español
    const cleanQuery = sanitizeVisualSearchQuery(rawQuery);
    if (!cleanQuery) {
      return res.status(400).json({ error: "Parámetro 'query' o 'q' requerido" });
    }

    const parsedLimit = parseInt(body.limit ?? queryParams.limit ?? 12, 10);
    const limit = Math.min(24, Math.max(6, Number.isFinite(parsedLimit) ? parsedLimit : 12));
    const description = (body.description || queryParams.description || "").trim();

    // 1. Identificación de categoría y construcción de facetas visuales especializadas
    const qLower = cleanQuery.toLowerCase();
    const isBlower = /soplador|fan|turb|ventilador|jet|violent/i.test(qLower);
    const isGamepad = /mando|control|gamesir|gamepad|joystick/i.test(qLower);

    const facets = [];
    if (isBlower) {
      facets.push(
        { key: "mold", label: "Molde / Dispositivo 2 en 1", q: "Violent Fan Mini Jet Fan 2 in 1 blower vacuum" },
        { key: "box", label: "Caja / Empaque", q: "Violent Fan Mini Jet Fan packaging box" },
        { key: "kit", label: "Kit con Accesorios", q: "Violent Fan handheld air blower accessories kit" },
        { key: "variant", label: "Variante Comercial", q: "Violent Fan turbo jet fan 130000 RPM" }
      );
    } else if (isGamepad) {
      facets.push(
        { key: "mold", label: "Dispositivo / Molde", q: `${cleanQuery} wireless controller gamepad` },
        { key: "box", label: "Caja / Empaque", q: `${cleanQuery} packaging box retail` },
        { key: "kit", label: "Kit con Accesorios", q: `${cleanQuery} accesorios cable soporte` },
        { key: "variant", label: "Variante Comercial", q: `${cleanQuery} official model version` }
      );
    } else {
      facets.push(
        { key: "mold", label: "Dispositivo / Molde", q: `${cleanQuery} product studio` },
        { key: "box", label: "Caja / Empaque", q: `${cleanQuery} packaging retail box` },
        { key: "kit", label: "Kit con Accesorios", q: `${cleanQuery} kit accesorios` },
        { key: "variant", label: "Variante Comercial", q: `${cleanQuery} official model version` }
      );
    }

    // 2. Extractor Primario DuckDuckGo (Alta precisión e-commerce, evita contaminación de autos Mini Cooper)
    async function fetchDuckDuckGoFacet(queryStr, facetKey, facetLabel, staggerMs = 0) {
      if (staggerMs > 0) await new Promise(r => setTimeout(r, staggerMs));
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 11000) : null;
      try {
        const ddgHeaders = {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9,es;q=0.8"
        };
        const fetchOnce = async () => {
          const ddgSearchUrl = `https://duckduckgo.com/?q=${encodeURIComponent(queryStr)}&t=h_&iar=images&iax=images&ia=images`;
          const tokenRes = await fetch(ddgSearchUrl, {
            ...(controller ? { signal: controller.signal } : {}),
            headers: ddgHeaders
          });
          const ddgHtml = await tokenRes.text();
          const vqdMatch = ddgHtml.match(/vqd=([0-9-]+)/) || ddgHtml.match(/vqd=["']([0-9-]+)["']/) || ddgHtml.match(/vqd=([^&"']+)/);
          const vqd = vqdMatch ? vqdMatch[1] : null;
          if (!vqd) return null;

          const imagesUrl = `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(queryStr)}&vqd=${vqd}&f=,,,type:photo,&p=1`;
          const imgRes = await fetch(imagesUrl, {
            ...(controller ? { signal: controller.signal } : {}),
            headers: {
              ...ddgHeaders,
              "Referer": "https://duckduckgo.com/"
            }
          });
          if (!imgRes.ok) return null;
          return await imgRes.json();
        };

        let data = await fetchOnce();
        if (!data || !Array.isArray(data.results) || data.results.length === 0) {
          await new Promise(r => setTimeout(r, 700));
          data = await fetchOnce();
        }
        if (!data) return [];
        return (data.results || [])
          .filter(r => r && r.image && r.image.startsWith("http"))
          .map(r => {
            let domain = "web";
            try { domain = new URL(r.image).hostname.replace(/^www\./, ""); } catch { domain = r.domain || "web"; }
            return {
              title: r.title || cleanQuery,
              imageUrl: r.image,
              thumbnail: r.thumbnail || r.image,
              width: r.width || 800,
              height: r.height || 800,
              source: domain,
              facet: facetKey,
              facetLabel: facetLabel
            };
          })
          .filter(item => isRelevantVisualSearchResult(item, cleanQuery))
          .slice(0, 6);
      } catch (err) {
        return [];
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    // 3. Extractor Secundario Bing Async con filtros de exclusión (descarta autos, wallpapers y turismo)
    async function fetchBingFacet(facetObj) {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
      try {
        const bingUrl = `https://www.bing.com/images/async?q=${encodeURIComponent(facetObj.q)}&first=1&count=12&mmasync=1`;
        const bRes = await fetch(bingUrl, {
          ...(controller ? { signal: controller.signal } : {}),
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9,es;q=0.8"
          }
        });
        if (!bRes.ok) return [];
        const html = await bRes.text();
        const regex = /m="(\{[^"]*?murl[^"]*?\})"/g;
        let match;
        const items = [];
        while ((match = regex.exec(html)) !== null && items.length < 10) {
          try {
            const parsed = JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
            if (!parsed.murl || !parsed.murl.startsWith("http")) continue;
            let domain = "web";
            try { domain = new URL(parsed.murl).hostname.replace(/^www\./, ""); } catch {}

            const titleClean = (parsed.t || parsed.desc || "").replace(/[\uE000-\uF8FF]/g, "").replace(/&#\d+;/g, "").trim();
            const candidate = {
              title: titleClean || cleanQuery,
              imageUrl: parsed.murl,
              thumbnail: parsed.turl || parsed.murl,
              width: parsed.ow || 800,
              height: parsed.oh || 800,
              source: domain,
              facet: facetObj.key,
              facetLabel: facetObj.label
            };
            if (!isRelevantVisualSearchResult(candidate, cleanQuery)) continue;
            items.push(candidate);
          } catch (e) {}
        }
        return items;
      } catch (err) {
        return [];
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    // Ejecutar facetas en paralelo con ligero escalonamiento anti-throttle en DuckDuckGo
    const ddgPromises = facets.map((f, idx) => fetchDuckDuckGoFacet(f.q, f.key, f.label, idx * 220));
    const bingPromises = facets.map(f => fetchBingFacet(f));
    const [ddgSettled, bingSettled] = await Promise.all([
      Promise.allSettled(ddgPromises),
      Promise.allSettled(bingPromises)
    ]);

    const facetResults = [];
    for (let i = 0; i < facets.length; i++) {
      const ddgItems = ddgSettled[i].status === "fulfilled" ? ddgSettled[i].value : [];
      const bingItems = bingSettled[i].status === "fulfilled" ? bingSettled[i].value : [];
      // DuckDuckGo primero por precisión de producto, complementado con Bing filtrado
      facetResults.push([...ddgItems, ...bingItems]);
    }

    // 4. Algoritmo de Fusión Google Lens: Round-Robin Interleaving + Diversidad de Dominio
    const formatted = [];
    const seenUrls = new Set();
    const domainCounts = {};
    const maxPerDomain = 2;

    let maxLen = 0;
    for (const list of facetResults) {
      if (list.length > maxLen) maxLen = list.length;
    }

    // Ronda 1: Intercalar garantizando 1 de cada faceta (dispositivo, caja, kit, variante)
    for (let round = 0; round < maxLen; round++) {
      for (const list of facetResults) {
        if (round < list.length) {
          const item = list[round];
          const normUrl = item.imageUrl.toLowerCase().split('?')[0];
          if (seenUrls.has(normUrl)) continue;

          const dCount = domainCounts[item.source] || 0;
          if (dCount >= maxPerDomain && formatted.length < limit) {
            continue;
          }

          seenUrls.add(normUrl);
          domainCounts[item.source] = dCount + 1;
          formatted.push(item);
          if (formatted.length >= limit) break;
        }
      }
      if (formatted.length >= limit) break;
    }

    // Ronda 2: Si aún falta para el límite, admitir los restantes no duplicados
    if (formatted.length < limit) {
      for (const list of facetResults) {
        for (const item of list) {
          const normUrl = item.imageUrl.toLowerCase().split('?')[0];
          if (!seenUrls.has(normUrl)) {
            seenUrls.add(normUrl);
            formatted.push(item);
            if (formatted.length >= limit) break;
          }
        }
        if (formatted.length >= limit) break;
      }
    }

    return res.status(200).json({
      success: true,
      query: cleanQuery,
      total: formatted.length,
      results: formatted
    });

  } catch (err) {
    console.error("Error en api/search-product-images:", err);
    return res.status(500).json({ error: err.message });
  }
};
