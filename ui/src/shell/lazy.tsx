// Load a dialog's code the first time it is shown (keeps the main bundle small).
import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';

export function lazyComponent<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let cached: ComponentType<P> | null = null;
  return (props: P) => {
    const [C, setC] = useState<ComponentType<P> | null>(cached);
    useEffect(() => { if (!C) load().then(c => { cached = c; setC(() => c); }); }, []);
    return C ? <C {...props} /> : null;
  };
}
