/* Web Worker: Pipeline de Segmentación IA, Supresión de Manos y Normalización 1:1 (Background Thread) */
import { isSkinPixel, inpaintHandOcclusions } from "../utils/SkinInpainter.js";

let bgRemovalLib = null;

async function loadEngine() {
  if (bgRemovalLib) return bgRemovalLib;
  try {
    bgRemovalLib = await import("https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.5.7/+esm");
  } catch (err) {
    bgRemovalLib = await import("https://unpkg.com/@imgly/background-removal@1.5.7/dist/index.mjs");
  }
  return bgRemovalLib;
}

void isSkinPixel;

function composeSquareWhite(canvasSource, size = 800, paddingRatio = 0.08) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, size, size);

  const maxDim = size * (1 - paddingRatio * 2);
  let srcW = canvasSource.width;
  let srcH = canvasSource.height;

  let destW = srcW;
  let destH = srcH;

  if (destW > maxDim || destH > maxDim) {
    if (destW > destH) {
      destH = Math.round((destH * maxDim) / destW);
      destW = maxDim;
    } else {
      destW = Math.round((destW * maxDim) / destH);
      destH = maxDim;
    }
  } else if (destW < maxDim && destH < maxDim) {
    const scale = maxDim / Math.max(destW, destH);
    destW = Math.round(destW * scale);
    destH = Math.round(destH * scale);
  }

  const posX = Math.round((size - destW) / 2);
  const posY = Math.round((size - destH) / 2);

  ctx.drawImage(canvasSource, posX, posY, destW, destH);
  return canvas;
}

self.onmessage = async (e) => {
  const { type, id, imageBlob, targetSize = 800 } = e.data || {};

  // Precalentamiento del motor en segundo plano al abrir el modal
  if (type === "init") {
    try {
      await loadEngine();
      self.postMessage({ type: "init_ready" });
    } catch (e) {}
    return;
  }

  if (!imageBlob) {
    self.postMessage({ type: "error", id, error: "No imageBlob provided" });
    return;
  }

  try {
    self.postMessage({ type: "progress", id, message: "Iniciando motor de IA..." });
    const engine = await loadEngine();
    if (!engine || typeof engine.removeBackground !== "function") {
      throw new Error("Motor de segmentación no disponible");
    }

    let lastReportedPct = -1;
    let lastReportedTime = 0;

    const transparentBlob = await engine.removeBackground(imageBlob, {
      model: "small",       // isnet_quint8 cuantizado: ~42MB y 3x más veloz que fp16
      device: "gpu",        // Aceleración WebGPU con fallback transparente
      proxyToWorker: false, // Ejecutar directamente en este background worker sin sub-workers anidados
      rescale: true,
      progress: (key, current, total) => {
        if (!total) return;
        const pct = Math.round((current / total) * 100);
        const now = Date.now();
        if (pct === 100 || (Math.abs(pct - lastReportedPct) >= 10 && now - lastReportedTime > 250)) {
          lastReportedPct = pct;
          lastReportedTime = now;
          const isDownload = key && (key.includes("fetch") || key.includes("download") || key.includes("onnx") || key.includes("wasm") || !key.includes("compute"));
          const actionText = isDownload ? `Descargando IA: ${pct}%` : `Segmentando producto: ${pct}%`;
          self.postMessage({ type: "progress", id, message: actionText });
        }
      }
    });

    // Inpainting de manos sobre OffscreenCanvas
    const bitmap = await createImageBitmap(transparentBlob);
    let cvW = bitmap.width;
    let cvH = bitmap.height;
    const maxInpaintDim = 640;
    if (cvW > maxInpaintDim || cvH > maxInpaintDim) {
      if (cvW > cvH) {
        cvH = Math.round((cvH * maxInpaintDim) / cvW);
        cvW = maxInpaintDim;
      } else {
        cvW = Math.round((cvW * maxInpaintDim) / cvH);
        cvH = maxInpaintDim;
      }
    }

    const tempCanvas = new OffscreenCanvas(cvW, cvH);
    const tempCtx = tempCanvas.getContext("2d", { willReadFrequently: true });
    tempCtx.drawImage(bitmap, 0, 0, cvW, cvH);

    self.postMessage({ type: "progress", id, message: "Detectando manos y reconstruyendo chasis..." });
    const handRepaired = inpaintHandOcclusions(tempCanvas);
    if (handRepaired) {
      self.postMessage({ type: "progress", id, message: "✓ Manos eliminadas y carcasa reconstruida." });
    }

    // Componer sobre lienzo blanco 1:1
    const finalCanvas = composeSquareWhite(tempCanvas, targetSize);
    const finalBlob = await finalCanvas.convertToBlob({ type: "image/jpeg", quality: 0.88 });

    self.postMessage({ type: "done", id, blob: finalBlob });
  } catch (err) {
    self.postMessage({ type: "error", id, error: err.message || String(err) });
  }
};
