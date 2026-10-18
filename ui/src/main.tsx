// BetterSPICE UI entry. The shell (ui/src/shell) owns layout; the editor (ui/src/editor) owns the canvas.
import { render } from 'preact';
import './styles/tokens.css';
import { App } from './shell/App';
import './agent/bridge'; // AI control API bridge (AG2): lets agents drive this UI

render(<App />, document.getElementById('app')!);
