/* Servicio de Generación de Copy y Fichas para Facebook Marketplace */

/**
 * Genera título optimizado y descripción para Facebook Marketplace usando Groq LLM vía Serverless Proxy o Fallback.
 * @param {Object} productData Datos del producto (title, description, priceUsd, priceNio)
 * @returns {Promise<{marketTitle: string, marketDescription: string, categorySuggestion: string}>}
 */
export async function generateMarketplaceListing(productData) {
  const { title = "", description = "", priceUsd = 0, priceNio = 0 } = productData || {};
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 55000) : null;

  try {
    const response = await fetch("/api/groq-copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "marketplace-listing",
        title,
        description,
        priceUsd,
        priceNio
      }),
      ...(controller ? { signal: controller.signal } : {})
    });

    if (response.ok) {
      const data = await response.json();
      if (data && data.marketTitle) {
        return data;
      }
    }
  } catch (err) {
    console.warn("Llamada a /api/groq-copy no disponible o falló:", err.message);
  } finally {
    if (timer) clearTimeout(timer);
  }

  // Fallback si no hay conexión o no está configurada la API
  const cleanLines = (description || "")
    .split("\n")
    .map(l => l.trim())
    .filter(l => l && !l.toLowerCase().includes("precio") && !l.includes("$") && !l.toLowerCase().includes("c$"))
    .slice(0, 5);

  const featureBullets = cleanLines.length > 0
    ? cleanLines.map(l => l.startsWith("•") ? l : `• 🚀 ${l}`).join("\n")
    : `• 🕹️ Condición: Artículo original verificado y garantizado físicamente\n• ⚡ Rendimiento: Alto desempeño y compatibilidad garantizada\n• 📦 Entrega: Disponible para retiro o entrega inmediata`;

  return {
    marketTitle: title.slice(0, 75),
    marketDescription: `✨ ${title}

⚡ CARACTERÍSTICAS PRINCIPALES:
${featureBullets}

🛡️ GARANTÍA & RESPALDO:
• Cobertura y garantía oficial MeltyDeays con revisión técnica presencial en tienda física.

🎁 THE WIRED CLUB (OFERTAS EXCLUSIVAS EN NUESTRA WEB):
• Visita nuestra página web oficial para explorar promociones y ofertas especiales de socios.
• 💎 Bono de Bienvenida: Recibe $5 USD en puntos (250 WP) al registrarte por primera vez desde tu dispositivo, canjeables por descuentos en artículos seleccionados de nuestro catálogo.

📲 PEDIDOS Y ATENCIÓN DIRECTA:
• WhatsApp / Teléfono: 5843-8412`,
    categorySuggestion: "Videojuegos y Consolas"
  };
}

/**
 * Limpia y estructura una publicación informal de Facebook para el Catálogo Web (Intro breve + viñetas técnicas).
 * @param {string} title Título del producto
 * @param {string} rawDescription Descripción original de Facebook
 * @returns {Promise<string>}
 */
export async function cleanCatalogDescriptionWithMeta(title, rawDescription = "", meta = {}) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 55000) : null;
  const rawExtras = meta?.extras_lista !== undefined ? meta.extras_lista : meta?.extrasList;
  const rawExtrasArr = Array.isArray(rawExtras)
    ? rawExtras.map(x => String(x || "").trim().replace(/\.+$/g, "").trim()).filter(Boolean)
    : (typeof rawExtras === "string" && rawExtras.trim()
      ? rawExtras.split(",").map(x => x.trim().replace(/\.+$/g, "").trim()).filter(Boolean)
      : []);
  const seenExtrasKeys = new Set();
  const extrasLista = [];
  for (const item of rawExtrasArr) {
    const key = item.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
    if (!key || seenExtrasKeys.has(key)) continue;
    seenExtrasKeys.add(key);
    extrasLista.push(item);
    if (extrasLista.length >= 25) break;
  }
  const productName = String(meta?.productName || meta?.optionalProductName || "").trim();

  try {
    const response = await fetch("/api/groq-copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "clean-catalog-description",
        title,
        titulo: title,
        description: rawDescription,
        descripcion_cruda: rawDescription,
        ...(extrasLista.length > 0 ? { extras_lista: extrasLista } : {}),
        ...(productName ? { productName } : {}),
        ...(meta?.brand ? { brand: meta.brand } : {}),
        ...(meta?.variant ? { variant: meta.variant } : {}),
        ...(meta?.category ? { category: meta.category } : {})
      }),
      ...(controller ? { signal: controller.signal } : {})
    });

    if (response.ok) {
      const data = await response.json();
      const descripcion = String(data?.descripcion || data?.catalogDescription || data?.cleanedDescription || "").trim();
      if (descripcion) {
        const tituloLimpio = String(data?.titulo_limpio || data?.suggestedTitle || "").trim();
        const rawTags = Array.isArray(data?.etiquetas)
          ? data.etiquetas
          : (Array.isArray(data?.seoTags) ? data.seoTags : (Array.isArray(data?.tags) ? data.tags : []));
        const etiquetas = rawTags.map(t => String(t || "").toLowerCase().trim()).filter(Boolean).slice(0, 10);
        return {
          titulo_limpio: tituloLimpio,
          descripcion,
          etiquetas,
          catalogDescription: descripcion,
          aiProvider: data.aiProvider || null,
          aiModel: data.aiModel || null,
          suggestedTitle: tituloLimpio,
          seoTags: etiquetas,
          detectedBrand: data.detectedBrand || "",
          researchUsed: Boolean(data.researchUsed)
        };
      }
    }
  } catch (err) {
    console.warn("Llamada a /api/groq-copy (clean) no disponible:", err.message);
  } finally {
    if (timer) clearTimeout(timer);
  }

  const fallbackDesc = `${title} verificado para miembros The Wired Club.
• Estado: Artículo original verificado físicamente en tienda
• Garantía: Cobertura oficial MeltyDeays por 30 días
• Entrega: Entrega física y prueba técnica en mostrador`;
  return {
    titulo_limpio: "",
    descripcion: fallbackDesc,
    etiquetas: [],
    catalogDescription: fallbackDesc,
    aiProvider: null,
    aiModel: null,
    suggestedTitle: "",
    seoTags: [],
    detectedBrand: "",
    researchUsed: false
  };
}

export async function cleanCatalogDescription(title, rawDescription = "", meta = {}) {
  const res = await cleanCatalogDescriptionWithMeta(title, rawDescription, meta);
  return res.catalogDescription;
}

/**
 * Genera una descripción combinada para un combo de productos basada en sus descripciones individuales.
 * @param {string} comboTitle Título del combo
 * @param {Array<{title: string, description: string}>} items Lista de productos del combo
 * @returns {Promise<string>}
 */
export async function generateComboCombinedDescription(comboTitle, items = []) {
  const itemsContext = items.map((it, idx) => `PRODUCTO #${idx + 1}: ${it.title}\nDESCRIPCIÓN: ${it.description || 'Sin descripción'}`).join("\n\n");
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 55000) : null;

  try {
    const response = await fetch("/api/groq-copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "combine-combo-descriptions",
        title: comboTitle,
        description: itemsContext
      }),
      ...(controller ? { signal: controller.signal } : {})
    });

    if (response.ok) {
      const data = await response.json();
      if (data && data.combinedDescription) {
        return data.combinedDescription;
      }
    }
  } catch (err) {
    console.warn("Llamada a /api/groq-copy (combine) no disponible:", err.message);
  } finally {
    if (timer) clearTimeout(timer);
  }

  // Fallback mejorado: Intenta combinar títulos y descripciones si la IA falla
  const combinedTitles = items.map(it => it.title).join(", ");
  const allFeatures = items
    .flatMap(it => (it.description || "").split("\n"))
    .map(l => l.trim().replace(/^[•\-\*▸►]\s*/, ""))
    .filter(l => l.length > 10 && !l.toLowerCase().includes("precio"))
    .slice(0, 6); // Tomar las primeras 6 características encontradas

  const bullets = allFeatures.length > 0 
    ? allFeatures.map(f => `• ${f}`).join("\n")
    : `• Versatilidad: Productos seleccionados por su alta compatibilidad y rendimiento.\n• Valor: Ahorro exclusivo al adquirir el conjunto completo.\n• Garantía: Respaldo oficial para cada artículo del combo.`;

  return `Este paquete especial optimizado combina lo mejor de: ${combinedTitles}.

${bullets}`;
}
