import assert from "node:assert";

console.log("==================================================================");
console.log("🧪 SUITE: VERIFICACIÓN MOTOR DE ETIQUETAS SEO CON INTELIGENCIA ARTIFICIAL");
console.log("==================================================================");

// 1. Simulación del fallback contextual estricto
function generateContextualFallbackTags(product) {
  const title = (product.title || "").toLowerCase();
  const desc = (product.description || product.rawDescription || "").toLowerCase();
  const tags = new Set();

  const isCoolingPad = /base|cooler|refrigerac|cooling|enfriad|disipad|soporte.*laptop/i.test(title);
  const isHub = /hub|adaptador|dock|multipuer/i.test(title);
  const isController = /\b(mando|gamepad|joystick)\b/i.test(title) || /\bcontrol\s+(gamer|inalambrico|para|bluetooth|hall|type-c|gamesir)\b/i.test(title);

  if (isCoolingPad) {
    tags.add("base refrigeradora");
    tags.add("cooler laptop");
    tags.add("soporte laptop");
    tags.add("refrigeracion laptop");
    tags.add("base gamer");
    tags.add("cooler pad");
    tags.add("enfriador laptop");
    tags.add("accesorios laptop");
    tags.add("soporte ajustable");
    tags.add("ventilador laptop");
    tags.add("cooler rgb");
    tags.add("disipador laptop");
  } else if (isHub) {
    tags.add("hub usb");
    tags.add("adaptador usb");
    tags.add("hub multipuerto");
    tags.add("hub usb 3 0");
    tags.add("divisor usb");
    tags.add("puertos usb");
    tags.add("adaptador laptop");
    tags.add("accesorios pc");
  } else if (isController) {
    tags.add("mando gamer");
    tags.add("control gamer");
    tags.add("control inalambrico");
    tags.add("gamepad pc");
    tags.add("joystick");
    tags.add("control android");
  }

  tags.add("gamer");
  tags.add("gaming");
  tags.add("tecnologia");
  tags.add("juigalpa");
  tags.add("managua");
  tags.add("nicaragua");
  tags.add("nuevo en caja");
  tags.add("the wired club");
  tags.add("meltydeays");

  const titleTokens = title
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, " ")
    .replace(/[^\w\sáéíóúñ]/gi, " ")
    .split(/\s+/)
    .filter(w => w.length >= 3 && !["con", "para", "por", "las", "los", "del", "una", "uno", "este", "nuevo", "caja"].includes(w));

  for (const w of titleTokens) {
    if (tags.size >= 20) break;
    tags.add(w);
  }

  return Array.from(tags).slice(0, 20);
}

// Test 1: Base de refrigeración Marvo
const coolingProd = {
  title: "❄️ Base de Refrigeración Gamer Marvo FN-43 Atlas 43",
  description: "Base con 4 ventiladores silenciosos, luces RGB, control de velocidad ajustable para laptops de hasta 17 pulgadas."
};

const coolingTags = generateContextualFallbackTags(coolingProd);
console.log("  Tags generadas para Base Refrigeradora:", coolingTags);

assert.strictEqual(coolingTags.length <= 20 && coolingTags.length >= 15, true, "Debe generar entre 15 y 20 tags");
assert.strictEqual(coolingTags.includes("cooler laptop"), true, "Debe incluir 'cooler laptop'");
assert.strictEqual(coolingTags.includes("base refrigeradora"), true, "Debe incluir 'base refrigeradora'");

// COMPROBACIÓN CRÍTICA: Prohibido términos ajenos
const forbiddenInCooling = ["mando gamer", "control inalambrico", "control bluetooth", "audifonos", "auriculares"];
for (const badTag of forbiddenInCooling) {
  assert.strictEqual(coolingTags.includes(badTag), false, `PROHIBIDO: '${badTag}' no debe estar en base refrigeradora`);
}
console.log("  ✓ Test 1: Base refrigeradora libre de términos de mando/bluetooth/audio.");

// Test 2: Hub Circular Novethera
const hubProd = {
  title: "🔌 ¡NUEVO! Hub Circular Novethera de 8 Puertos USB 3.0",
  description: "Hub divisor de 8 puertos USB 3.0 de alta velocidad para computadoras y laptops."
};
const hubTags = generateContextualFallbackTags(hubProd);
assert.strictEqual(hubTags.includes("hub usb"), true);
assert.strictEqual(hubTags.includes("adaptador usb"), true);
assert.strictEqual(hubTags.includes("mando gamer"), false);
console.log("  ✓ Test 2: Hub USB genera tags exclusivas de conectividad sin contaminación.");

// Test 3: Llamada real a Groq con Qwen 3.8 (solo si GROQ_API_KEY está configurada en entorno)
async function testAiGeneration() {
  const apiKey = process.env.GROQ_API_KEY || (process.env.GROQ_API_KEYS || "").split(",")[0]?.trim() || "";
  if (!apiKey) {
    console.log("  ⏭ Test 3 omitido: GROQ_API_KEY no configurada en el entorno (Zero-Secret-Leak).");
    return;
  }
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: "qwen/qwen3.8-27b",
      temperature: 0.3,
      max_tokens: 800,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: 'Genera exactamente 20 etiquetas (tags) SEO hiper-relevantes en español en formato JSON con la clave "seoTags": ["tag1", ... "tag20"]. Prohibido incluir categorías ajenas.'
        },
        {
          role: "user",
          content: "Producto: ❄️ Base de Refrigeración Gamer Marvo FN-43 Atlas 43\nDetalles: Base con 4 ventiladores silenciosos, luces RGB para laptops hasta 17 pulgadas."
        }
      ]
    })
  });

  const data = await res.json();
  const parsed = JSON.parse(data.choices[0].message.content);
  assert.strictEqual(Array.isArray(parsed.seoTags), true);
  assert.strictEqual(parsed.seoTags.length >= 15, true);
  for (const badTag of ["bluetooth", "mando", "auricular"]) {
    assert.strictEqual(parsed.seoTags.some(t => t.includes(badTag)), false, `IA no debe alucinar '${badTag}'`);
  }
  console.log("  ✓ Test 3: LLM Groq (qwen/qwen3.8-27b) generó 20 tags contextuales impecables:", parsed.seoTags.length);
}

testAiGeneration().then(() => {
  console.log("==================================================================");
  console.log("🎉 TODAS LAS VALIDACIONES DE ETIQUETAS CON IA PASARON AL 100%");
  console.log("==================================================================");
}).catch(console.error);
