// The hosted web app (app.bspicesim.com) is the browser build made with `npm run build:web` (vite --mode web, which
// reads ui/.env.web and sets VITE_BS_WEB=1). The desktop app and the plain dev/browser build leave it unset, so every
// web-only behaviour hangs off this one flag and the desktop build is unchanged.
export const IS_WEB_APP: boolean = import.meta.env?.VITE_BS_WEB === '1' || import.meta.env?.MODE === 'webos';
