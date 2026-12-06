declare module 'heic-convert' {
  interface HeicConvertOptions {
    buffer: Uint8Array | Buffer;
    format: 'PNG' | 'JPEG';
    quality?: number;
  }
  function convert(options: HeicConvertOptions): Promise<Buffer>;
  export default convert;
}
