/* Vercel Serverless Function: Generación de Copy y Fichas Facebook Marketplace con Groq LLM */

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { action = "marketplace-listing", title = "", description = "", category = "", brand = "", priceUsd = 0, priceNio = 0, isCombo = false, comboItems = [] } = req.body || {};
  const GROQ_KEYS = (process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || "")
    .split(",")
    .map(k => k.trim())
    .filter(Boolean);

  // MODO 1: Limpieza y estructuración técnica para Catálogo Web (Facebook -> Web)
  if (action === "clean-catalog-description") {
    const fallbackDesc = `${title} verificado para miembros The Wired Club.
• Estado: Artículo original verificado físicamente en tienda
• Garantía: Cobertura oficial MeltyDeays por 30 días
• Entrega: Entrega física y prueba técnica en mostrador`;

    if (GROQ_KEYS.length === 0) {
      return res.status(200).json({ catalogDescription: fallbackDesc });
    }

    const cleanSystemPrompt = `Eres el catalogador técnico oficial de "MeltyDeays · The Wired Club" (tienda especializada en periféricos, mandos y hardware gaming).
Tu tarea es convertir títulos y publicaciones informales de Facebook Marketplace en descripciones técnicas formales, limpias y atractivas para el catálogo de la tienda web.

ESTRUCTURA EXACTA OBLIGATORIA:
1. Primera línea: Un resumen breve, profesional y atractivo del producto (ej: "Controlador bluetooth multiplataforma de grado competitivo con joysticks electromagnéticos anti-drift.").
2. Siguientes líneas: Viñetas técnicas con especificaciones deducidas y limpias, con el formato exacto "• Categoría: Detalle técnico".

REGLAS ESTRICTAS DE LIMPIEZA:
- ELIMINAR completamente: números de teléfono, enlaces de WhatsApp, lugares de entrega ("metrocentro", "galerías", etc.), "inbox", "precio negociable", frases de chat informal o emojis.
- Responde ÚNICAMENTE el texto formateado final, sin saludos ni introducciones.`;

    for (const apiKey of GROQ_KEYS) {
      try {
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
            temperature: 0.2,
            messages: [
              { role: "system", content: cleanSystemPrompt },
              { role: "user", content: `Título: ${title}\nTexto o detalles de Facebook: ${description || title}` }
            ]
          })
        });

        if (response.ok) {
          const data = await response.json();
          const content = data.choices?.[0]?.message?.content?.trim();
          if (content && content.length > 20) {
            return res.status(200).json({ catalogDescription: content });
          }
        }
      } catch (err) {
        console.warn("Rotación de clave en clean-catalog-description:", err.message);
      }
    }

    return res.status(200).json({ catalogDescription: fallbackDesc });
  }

  // MODO 3: Combinación de descripciones para Combos
  if (action === "combine-combo-descriptions") {
    const fallbackCombined = `Este paquete especial incluye varios productos seleccionados por su calidad y compatibilidad.
• Versatilidad: Conjunto optimizado para ofrecer el mejor rendimiento.
• Valor: Ahorro exclusivo al adquirir el combo completo.
• Respaldo: Cada artículo cuenta con su propia garantía MeltyDeays.`;

    if (GROQ_KEYS.length === 0) {
      return res.status(200).json({ combinedDescription: fallbackCombined });
    }

    const combineSystemPrompt = `Eres el redactor técnico y experto en ventas de "MeltyDeays · The Wired Club". 
Tu tarea es crear una descripción ÚNICA Y SINTETIZADA para un COMBO DE PRODUCTOS (paquete especial).

REGLAS CRÍTICAS DE REDACCIÓN:
1. SINTETIZA, NO LISTES: No te limites a decir "Producto 1: X, Producto 2: Y". Debes fusionar las ventajas de todos los productos en una sola narrativa coherente.
2. INTRODUCCIÓN MAESTRA: Comienza con una frase potente que explique el valor del conjunto completo (ej: "La solución definitiva de carga y conectividad para tu ecosistema móvil").
3. LISTA DE BENEFICIOS FUSIONADOS: Crea una lista de viñetas (bullets) que combine las especificaciones más importantes de TODOS los artículos. Si ambos productos tienen protección, crea una sola viñeta de "Protección Avanzada". Si uno es un cargador y otro un cable, destaca la "Sinergia de Carga Rápida".
4. EMOJIS SEMÁNTICOS: Usa emojis que representen fielmente cada característica (⚡ para potencia, 🛡️ para seguridad, 🧵 para durabilidad, 📏 para dimensiones, etc.).
5. MANTÉN EL FORMATO: Responde ÚNICAMENTE el texto final (Intro + Viñetas).
6. CANTIDAD DE DETALLES: Asegúrate de extraer al menos 6-8 puntos clave si el combo tiene varios productos, cubriendo lo mejor de cada uno de forma técnica y profesional.`;

    for (const apiKey of GROQ_KEYS) {
      try {
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
            temperature: 0.5,
            messages: [
              { role: "system", content: combineSystemPrompt },
              { role: "user", content: `Título del Combo: ${title}\n\nDetalles de los productos integrantes:\n${description}` }
            ]
          })
        });

        if (response.ok) {
          const data = await response.json();
          const content = data.choices?.[0]?.message?.content?.trim();
          if (content && content.length > 50) {
            return res.status(200).json({ combinedDescription: content });
          }
        }
      } catch (err) {
        console.warn("Rotación de clave en combine-combo-descriptions:", err.message);
      }
    }

    return res.status(200).json({ combinedDescription: fallbackCombined });
  }

  // MODO 2: Ficha comercial persuasiva y estética para publicar en Marketplace (Web -> Facebook)
  function getContextualEmojiForFeature(text) {
    const t = text.toLowerCase();
    if (/viento|soplador|turbo|flujo|aspirador|aire|enfriad|disipad|ventilad|fan/.test(t)) return "🌪️";
    if (/motor|brushless|rpm|potencia|velocidad|fuerza|watts/.test(t)) return "⚡";
    if (/bater[ií]a|mah|recargable|autonom[ií]a|carga|duraci[oó]n/.test(t)) return "🔋";
    if (/boquilla|magn[eé]tica|filtro|lavable|dep[oó]sito|accesorio|cepillo/.test(t)) return "🧲";
    if (/inal[aá]mbrico|bluetooth|wifi|conexi[oó]n|type-c|usb|puerto|cable/.test(t)) return "🔌";
    if (/laptop|pc|computador|teclado|consola|celular|auto|compatible|mantenimiento/.test(t)) return "💻";
    if (/linterna|luz|led|ilumina|alumbra|rgb/.test(t)) return "💡";
    if (/silencio|silencioso|ruido|db|sonido/.test(t)) return "🔇";
    if (/ergon[oó]mico|agarre|diseño|aluminio|port[aá]til|bolsillo|peso/.test(t)) return "🖐️";
    if (/2 en 1|multifunci[oó]n|funci[oó]n/.test(t)) return "🔄";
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
    const prodNorm = normalizeTagKey(`${prodInfo.title || ""} ${prodInfo.description || ""} ${prodInfo.category || ""} ${prodInfo.brand || ""}`);
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(rawTags) ? rawTags : []) {
      const clean = normalizeSeoTag(raw);
      if (clean.length < 2) continue;
      if (clean.split(/\s+/).length > 4) continue;
      const key = normalizeTagKey(clean);
      if (!key || key.length < 2 || seen.has(key)) continue;
      if (/\b(mando|gamepad|joystick|auricular|audifono|headset)\b/.test(key) && !prodNorm.includes(key.split(" ")[0])) {
        continue;
      }
      seen.add(key);
      out.push(clean);
      if (out.length >= maxTags) break;
    }
    return out;
  }

  function buildFallbackSeoTags(prodTitle = "", prodDesc = "", prodCategory = "", prodBrand = "") {
    const titleLower = String(prodTitle || "").toLowerCase();
    const fullLower = `${titleLower} ${String(prodDesc || "").toLowerCase()} ${String(prodCategory || "").toLowerCase()}`;
    const candidates = [];

    if (/base|cooler|refrigerac|cooling|enfriad|disipad|soporte.*laptop/i.test(titleLower)) {
      candidates.push("base refrigeradora", "cooler laptop", "soporte laptop", "refrigeracion laptop", "base gamer", "cooler pad", "enfriador laptop", "accesorios laptop", "soporte ajustable", "ventilador laptop", "cooler rgb", "disipador laptop");
    } else if (/\bhub\b|adaptador|dock|multipuer/i.test(titleLower)) {
      candidates.push("hub usb", "adaptador usb", "hub multipuerto", "hub usb 3 0", "divisor usb", "puertos usb", "adaptador laptop", "accesorios pc");
    } else if (/jet\s*fan|soplador|turbina|aspiradora|aire\s*comprimido|duster/i.test(titleLower)) {
      candidates.push("soplador de aire", "jet fan", "mini soplador", "limpiador pc", "aspiradora portatil", "aire comprimido", "limpieza electronica", "accesorios pc");
    } else if (/\b(mando|gamepad|joystick)\b/i.test(titleLower) || /\bcontrol\s+(gamer|inalambrico|para|bluetooth|hall|type-c|gamesir|xbox|ps4|ps5|switch)\b/i.test(titleLower)) {
      candidates.push("mando gamer", "control gamer", "control inalambrico", "gamepad pc", "joystick", "control android");
    } else if (/auricular|aud[ií]fono|headset|earphone|headphone|earbud|airpod/i.test(titleLower)) {
      candidates.push("audifonos gamer", "auriculares", "audifonos inalambricos", "headset gamer", "audio hifi", "accesorios audio");
    } else if (/mousepad|mouse\s*pad|alfombrilla/i.test(titleLower)) {
      candidates.push("mousepad gamer", "alfombrilla mouse", "tapete gamer", "perifericos pc", "accesorios setup");
    } else if (/teclado|keyboard/i.test(titleLower) && !/combo/i.test(titleLower)) {
      candidates.push("teclado gamer", "teclado mecanico", "teclado rgb", "perifericos pc", "accesorios pc");
    } else if (/\b(mouse|rat[oó]n)\b/i.test(titleLower) && !/combo/i.test(titleLower)) {
      candidates.push("mouse gamer", "mouse optico", "mouse rgb", "perifericos pc", "accesorios pc");
    } else if (/combo|pack|kit\s*gamer/i.test(titleLower)) {
      candidates.push("combo gamer", "kit gamer", "perifericos pc", "setup gamer", "accesorios pc");
    } else if (/power\s*bank|powerbank|cargador|bater[ií]a/i.test(titleLower)) {
      candidates.push("power bank", "cargador portatil", "bateria externa", "carga rapida", "accesorios celular");
    } else if (/repetidor|extensor|router|wi-?fi/i.test(titleLower)) {
      candidates.push("repetidor wifi", "router wifi", "extensor wifi", "redes internet", "accesorios red");
    } else if (/parlante|bocina|speaker|altavoz/i.test(titleLower)) {
      candidates.push("parlante bluetooth", "bocina portatil", "altavoz", "audio portatil");
    } else if (/smartwatch|reloj/i.test(titleLower)) {
      candidates.push("smartwatch", "reloj inteligente", "reloj deportivo", "accesorios celular");
    } else if (/laptop|notebook|computadora|pc\s*gamer|monitor/i.test(titleLower)) {
      candidates.push("laptop", "computadora", "pc gamer", "computacion");
    }

    if (prodBrand && String(prodBrand).trim()) {
      candidates.push(String(prodBrand).trim().toLowerCase());
    }

    const stop = new Set(["con", "para", "por", "las", "los", "una", "uno", "este", "nuevo", "nueva", "caja", "del", "que", "original", "garantia"]);
    const words = normalizeTagKey(prodTitle)
      .split(/\s+/)
      .filter(w => (w.length >= 3 || /\d/.test(w)) && !stop.has(w));

    for (let i = 0; i < words.length - 1; i++) {
      candidates.push(`${words[i]} ${words[i + 1]}`);
    }
    candidates.push(...words);

    if (/gamer|gaming|rgb|fps|consola|switch|xbox|playstation/i.test(fullLower)) {
      candidates.push("gamer", "gaming");
    }
    candidates.push("tecnologia", "nuevo en caja", "juigalpa", "managua", "nicaragua");

    const descWords = normalizeTagKey(prodDesc)
      .split(/\s+/)
      .filter(w => w.length >= 4 && !stop.has(w));
    candidates.push(...descWords);

    return sanitizeSeoTags(candidates, { title: prodTitle, description: prodDesc, category: prodCategory, brand: prodBrand }, 20);
  }

  function buildComboMarketplaceCopyApi(prodTitle, items = [], comboUsdVal = 0, comboNioVal = 0) {
    const NUMBER_EMOJIS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣"];
    let sumUsd = 0;
    let sumNio = 0;

    const sections = items.map((it, idx) => {
      const numEmoji = NUMBER_EMOJIS[idx] || `${idx + 1}.`;
      const itemTitle = String(it?.title || it?.name || `Artículo ${idx + 1}`).trim();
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

      const bullets = String(it?.description || "")
        .split("\n")
        .map(l => l.trim().replace(/^[•\-\*]\s*/, ""))
        .filter(l => l.length >= 5 && !/\b(whatsapp|5843|cargotrans|precio)\b/i.test(l) && !/[$]|c\$/i.test(l))
        .slice(0, 4)
        .map(line => {
          const hasInitialEmoji = /^(\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff])/.test(line);
          const clean = line.length > 95 ? line.slice(0, 92).replace(/[,;.\s]+$/, "") + "..." : line;
          return hasInitialEmoji ? `• ${clean}` : `• ${getContextualEmojiForFeature(clean)} ${clean}`;
        });

      const finalBullets = bullets.length > 0
        ? bullets.join("\n")
        : "• ✅ Artículo original verificado en tienda\n• ⚡ Alto desempeño y compatibilidad garantizada";
      const priceLine = itemUsd > 0
        ? `💵 Precio individual por separado: C$ ${itemNio.toLocaleString("en-US")} ($${itemUsd.toFixed(2)} USD)`
        : `💵 Incluido en el paquete`;
      return `${numEmoji} ${itemTitle}\n${finalBullets}\n${priceLine}`;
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
      compLines.push(`• 🔥 ¡Ahorras C$ ${savingsNio.toLocaleString("en-US")} ($${savingsUsd.toFixed(2)} USD · ${savingsPct}% OFF) llevando el combo completo!`);
    }

    return `✨ ${String(prodTitle || "Combo Especial").trim()}

✨ PACK COMBO ${items.length} EN 1 — DESGLOSE DE ARTÍCULOS INCLUIDOS:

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
• 📍 Entregas personales en Juigalpa y envíos seguros a toda Nicaragua por CargoTrans o buses`;
  }

  const isComboListing = Boolean(isCombo && Array.isArray(comboItems) && comboItems.length >= 2);
  const comboDescription = isComboListing ? buildComboMarketplaceCopyApi(title, comboItems, priceUsd, priceNio) : "";
  const comboTagContext = isComboListing
    ? `${description}\n${comboItems.map(it => `${it?.title || it?.name || ""} ${it?.description || ""}`).join("\n")}`
    : description;

  if (GROQ_KEYS.length === 0) {
    return res.status(200).json({
      marketTitle: title.slice(0, 75),
      marketDescription: isComboListing ? comboDescription : buildFallbackMarketplaceCopy(title, description),
      categorySuggestion: "Videojuegos y Consolas",
      seoTags: buildFallbackSeoTags(title, comboTagContext, category, brand),
      tagSource: "fallback"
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

  const userPrompt = `Producto: ${title}
Detalles técnicos o descripción web: ${description}
(Nota: NUNCA incluyas menciones de precio en el texto de la descripción)`;

  for (const apiKey of GROQ_KEYS) {
    for (const model of ["qwen/qwen3.8-27b", "openai/gpt-oss-120b"]) {
      try {
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            temperature: 0.3,
            max_tokens: 800,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt }
            ]
          })
        });

        if (response.ok) {
          const data = await response.json();
          const content = data.choices?.[0]?.message?.content;
          if (content) {
            const parsed = JSON.parse(content);
            if (parsed && (parsed.marketDescription || parsed.seoTags)) {
              const sanitizedTags = sanitizeSeoTags(parsed.seoTags, { title, description: comboTagContext, category, brand }, 20);
              parsed.seoTags = sanitizedTags.length > 0
                ? sanitizedTags
                : buildFallbackSeoTags(title, comboTagContext, category, brand);
              if (isComboListing) {
                parsed.marketDescription = comboDescription;
              }
              parsed.tagSource = sanitizedTags.length > 0 ? "groq" : "fallback";
              return res.status(200).json(parsed);
            }
          }
        }
      } catch (err) {
        console.warn("Rotación de clave/modelo Groq en groq-copy:", err.message);
      }
    }
  }

  return res.status(200).json({
    marketTitle: title.slice(0, 75),
    marketDescription: isComboListing ? comboDescription : buildFallbackMarketplaceCopy(title, description),
    categorySuggestion: "Videojuegos y Consolas",
    seoTags: buildFallbackSeoTags(title, comboTagContext, category, brand),
    tagSource: "fallback"
  });
};
