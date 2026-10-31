// Module hook for the tests: lets plain node load src/*.ts files whose imports have no extension (as tsc/vite want).
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && !/\.\w+$/.test(specifier)) return next(specifier + '.ts', context);
    throw e;
  }
}
