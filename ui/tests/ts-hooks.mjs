// Module hook for the tests: lets plain node load src/*.ts files whose imports have no extension (as tsc/vite want).
// An extensionless relative import is taken as Vite takes it: the file `x.ts` first, then the folder's `x/index.ts`
// (engine/js/JsEngine.ts imports './j2', a folder: node refuses that with ERR_UNSUPPORTED_DIR_IMPORT).
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) specifier = new URL('../src/' + specifier.slice(2), import.meta.url).href;
  try { return await next(specifier, context); }
  catch (e) {
    const missing = e.code === 'ERR_MODULE_NOT_FOUND' || e.code === 'ERR_UNSUPPORTED_DIR_IMPORT';
    if (!missing || !(specifier.startsWith('.') || specifier.startsWith('file:')) || /\.\w+$/.test(specifier)) throw e;
    try { return await next(specifier + '.ts', context); }
    catch (e2) { if (e2.code !== 'ERR_MODULE_NOT_FOUND') throw e2; }
    return next(specifier.replace(/\/$/, '') + '/index.ts', context);
  }
}
