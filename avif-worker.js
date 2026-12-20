// Encodes one picture at a time outside the page's own thread, so the page keeps responding.
import load from './vendor/jsquash-avif/avif_enc.js';

const encoder = load({ noInitialRun: true });
onmessage = async ({ data: { data, width, height, quality } }) => {
  const avif = (await encoder).encode(new Uint8Array(data.buffer), width, height, {
    quality, qualityAlpha: -1, speed: 4, subsample: 1, bitDepth: 8, tune: 0, denoiseLevel: 0, tileColsLog2: 0, tileRowsLog2: 0,
    chromaDeltaQ: false, sharpness: 0, enableSharpYUV: false, lossless: false,
  });
  postMessage(avif ? new Uint8Array(avif) : null);
};
