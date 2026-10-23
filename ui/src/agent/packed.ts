// Decoder for the desktop's packed results (src-tauri/src/packed.rs, `simulate_packed`):
//   "BSP1" | u32 LE header length | header JSON | zero padding to 8 | f64 LE numbers
// Every `{"$f64": [first, count]}` in the header becomes the plain number array it stands for, so the result is the
// same object `simulate` returns as JSON. No imports: also loaded directly by node in tests.

export function unpackResult(buf: ArrayBuffer): any {
  const u8 = new Uint8Array(buf);
  if (u8.length < 8 || u8[0] !== 0x42 || u8[1] !== 0x53 || u8[2] !== 0x50 || u8[3] !== 0x31) throw new Error('packed result: bad magic (expected BSP1)');
  const hl = new DataView(buf).getUint32(4, true);
  if (8 + hl > u8.length) throw new Error('packed result: truncated header');
  const header = JSON.parse(new TextDecoder().decode(u8.subarray(8, 8 + hl)));
  const data = Math.ceil((8 + hl) / 8) * 8;
  const nums = new Float64Array(buf, data, Math.floor((u8.length - data) / 8));
  const walk = (v: any): any => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const r = v.$f64;
      if (Array.isArray(r) && Object.keys(v).length === 1) {
        const [first, n] = r as [number, number];
        if (first + n > nums.length) throw new Error('packed result: array outside the data block');
        return Array.from(nums.subarray(first, first + n));
      }
      const o: Record<string, any> = {};
      for (const k of Object.keys(v)) o[k] = walk(v[k]);
      return o;
    }
    return v;
  };
  return walk(header);
}
