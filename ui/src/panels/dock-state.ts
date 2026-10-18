// Which extra tab of the bottom dock is shown instead of the scope ('none' = scope/bode/fft).
import { signal } from '@preact/signals';

export const dockExtra = signal<'none' | 'logic' | 'console' | 'diagnostics' | 'activity'>('none');
