// BetterSPICE UI entry. The shell (ui/src/shell) owns layout; the editor (ui/src/editor) owns the canvas.
import { render } from 'preact';
import './styles/tokens.css';
import { App } from './shell/App';

render(<App />, document.getElementById('app')!);
