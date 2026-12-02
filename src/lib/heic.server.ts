/** Pure-JS HEIC decoding: no native binaries, canvas, runtime WASM compilation or external service. */
export async function heicToJpeg(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: libheif } = await import("libheif-js");
  await libheif.ready;
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(bytes);
  try {
    const image = images[0];
    if (!image) throw new Error("Couldn't read the HEIC photo.");
    const width = image.get_width(), height = image.get_height();
    if (width <= 0 || height <= 0 || width * height > 20_000_000) throw new Error("That HEIC photo is too large to read.");
    const decoded = await new Promise<Uint8ClampedArray>((resolve, reject) => {
      image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (out) => {
        if (out) resolve(out.data); else reject(new Error("Couldn't read the HEIC photo."));
      });
    });
    // Limit the AI attachment size while keeping the original HEIC untouched in private storage.
    const scale = Math.min(1, 2000 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const pixels = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const from = (Math.min(height - 1, Math.floor(y / scale)) * width + Math.min(width - 1, Math.floor(x / scale))) * 4;
      const to = (y * w + x) * 4;
      pixels.set(decoded.subarray(from, from + 4), to);
    }
    const { encode } = await import("jpeg-js");
    return new Uint8Array(encode({ data: pixels, width: w, height: h }, 85).data);
  } finally {
    images.forEach((image) => image.free());
    decoder.decoder.delete();
  }
}