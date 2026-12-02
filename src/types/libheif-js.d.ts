declare module "libheif-js" {
  interface HeifImage {
    get_width(): number;
    get_height(): number;
    display(target: { data: Uint8ClampedArray; width: number; height: number }, done: (image: { data: Uint8ClampedArray } | null) => void): void;
    free(): void;
  }
  const libheif: {
    ready: Promise<unknown>;
    HeifDecoder: new () => { decode(buffer: Uint8Array): HeifImage[]; decoder: { delete(): void } };
  };
  export default libheif;
}