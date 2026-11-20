/// <reference types="vite/client" />

// the viewer's font stylesheet (vite.config.ts picks the site or the single-file one)
declare module '@fonts';

/** The git commit the build was made from (vite.config.ts define); absent in node tests. */
declare const __BS_COMMIT__: string;
