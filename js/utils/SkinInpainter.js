/* Detector cromático de piel humana e inpainting estructural de bordes sobre Canvas/OffscreenCanvas */

/**
 * Detecta si un píxel pertenece al espacio cromático de tonos de piel humana (YCbCr + Regla Empírica RGB).
 */
export function isSkinPixel(r, g, b) {
  // Regla empírica RGB (Kovacs / Peer et al.)
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const r_g = Math.abs(r - g);
  const isRgbSkin = (r > 90) && (g > 35) && (b > 15) && ((max - min) > 15) && (r_g > 12) && (r > g) && (r > b);

  // Espacio YCbCr (rango de dispersión cromática de piel)
  const cb = -0.169 * r - 0.331 * g + 0.500 * b + 128;
  const cr =  0.500 * r - 0.419 * g - 0.081 * b + 128;
  const isYcbcrSkin = (cb >= 77 && cb <= 127) && (cr >= 133 && cr <= 173);

  return isRgbSkin || isYcbcrSkin;
}

/**
 * Detecta y suprime manos/dedos que sostienen el producto, y reconstruye
 * áreas de contacto (inpainting de borde estructural) para evitar muescas o huecos.
 * Compatible tanto con HTMLCanvasElement (main thread) como OffscreenCanvas (Web Worker).
 *
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas
 * @returns {boolean} true si se detectó y reparó alguna oclusión por mano
 */
export function inpaintHandOcclusions(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const totalPixels = w * h;
  const skinMask = new Uint8Array(totalPixels);
  let skinCount = 0;

  // 1. Identificar píxeles de piel humana dentro del sujeto visible
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const a = data[idx + 3];
    if (a > 30) {
      if (isSkinPixel(data[idx], data[idx + 1], data[idx + 2])) {
        skinMask[i] = 1;
        skinCount++;
      }
    }
  }

  // Si menos del 0.05% de la imagen es piel, no hay manos sujetando
  if (skinCount < Math.max(20, Math.round(totalPixels * 0.0005))) {
    return false;
  }

  // 2. Clasificación: píxel de mano externa vs píxel de contacto/muesca en el chasis
  const inpaintQueue = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (skinMask[i] === 1) {
        let productNeighbors = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const ny = y + dy;
            const nx = x + dx;
            if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
              const ni = ny * w + nx;
              if (skinMask[ni] === 0 && data[ni * 4 + 3] > 100) {
                productNeighbors++;
              }
            }
          }
        }

        if (productNeighbors >= 3) {
          inpaintQueue.push(i);
        } else {
          data[i * 4 + 3] = 0;
          skinMask[i] = 0;
        }
      }
    }
  }

  // 3. Inpainting de difusión por parches vecinos para los píxeles de contacto
  const passes = 4;
  for (let pass = 0; pass < passes; pass++) {
    for (let k = 0; k < inpaintQueue.length; k++) {
      const i = inpaintQueue[k];
      if (skinMask[i] === 1) {
        const y = Math.floor(i / w);
        const x = i % w;
        let sumR = 0, sumG = 0, sumB = 0, validCount = 0;

        const neighbors = [
          (y - 1) * w + x, (y + 1) * w + x, y * w + (x - 1), y * w + (x + 1),
          (y - 1) * w + (x - 1), (y - 1) * w + (x + 1), (y + 1) * w + (x - 1), (y + 1) * w + (x + 1)
        ];

        for (const n of neighbors) {
          if (n >= 0 && n < totalPixels && skinMask[n] === 0 && data[n * 4 + 3] > 100) {
            sumR += data[n * 4];
            sumG += data[n * 4 + 1];
            sumB += data[n * 4 + 2];
            validCount++;
          }
        }

        if (validCount > 0) {
          const idx = i * 4;
          data[idx] = Math.round(sumR / validCount);
          data[idx + 1] = Math.round(sumG / validCount);
          data[idx + 2] = Math.round(sumB / validCount);
          data[idx + 3] = 255;
          skinMask[i] = 0;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return true;
}
