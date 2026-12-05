import {render} from 'preact';
import '../styles/tokens.css';
import {App} from '../shell/App';
import {PanelBoundary} from '../shell/ErrorBoundary';
import * as C from '../state/circuit';
import {running, disposeLiveWindow, time} from '../state/sim';
import {startOverstress} from '../state/overstress';
import {disposeAnalysisWindow} from '../panels/analysis/pool';
import {pickTheme} from '../state/ui';
import {binding, open, save, workspace} from './document';
import './style.css';

const dark = matchMedia('(prefers-color-scheme: dark)');
const syncTheme = () => pickTheme(dark.matches ? 'dark' : 'light');
syncTheme();
dark.addEventListener('change', syncTheme);

function inspect() {
  return {path: binding()?.path ?? null, running: running.peek(), simulationSeconds: time.peek()};
}

function dirty() {
  return C.dirty.peek() || C.docs.peek().some(tab => tab.dirty);
}

startOverstress();
async function start() {
  C.newDoc();
  try {
    await open(true);
  } catch (error) {
    workspace.message('Could not open this schematic: ' + (error instanceof Error ? error.message : String(error)));
  }
  render(<PanelBoundary name="window" label="Schematic editor"><App/></PanelBoundary>, document.getElementById('app')!);
  workspace.ready({
    inspect, save, dirty,
    dispose() {
      disposeAnalysisWindow();
      disposeLiveWindow();
    }
  });
}
void start();
