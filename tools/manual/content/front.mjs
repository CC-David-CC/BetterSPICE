// Front matter: Start here (one page, five doors) and Quick start (two pages, no choices).
import { meta, callout, k, m, ref, see, ifsee, steps, tip } from '../lib.mjs';

// ------------------------------------------------------------------ Start here
const startHere = () => `
<h1 class="h2">Start here</h1>
<p class="lead">Pick the line that sounds like you. Each one is a link.</p>
<div class="doors">
  <div class="door"><div class="q"><span>New to BetterSPICE</span>I want to see it work</div>
    <div class="go"><div>${ref('quick', 'Quick start: a running circuit in five minutes')}</div><div>${ref('t1', 'Tutorial 1: draw an RC filter and watch it run')}</div><div>${ref('install', 'Install and start')}</div></div></div>
  <div class="door"><div class="q"><span>Know what you want</span>I want to get something done</div>
    <div class="go"><div>${ref('tasks', 'Task index: every "How do I" in your words')}</div><div>${ref('howto-sim#Find the frequency response and the phase margin', 'Find the phase margin of a loop')}</div><div>${ref('howto-parts#Make a part from a datasheet', 'Make a part from a datasheet')}</div><div>${ref('howto-io#Import a KiCad or EasyEDA Pro design', 'Import a KiCad or EasyEDA Pro design')}</div></div></div>
  <div class="door stuck"><div class="q"><span>Something is wrong</span>It stopped, reads 0 V or looks wrong</div>
    <div class="go"><div>${ref('trouble', 'Troubleshooting by symptom, with the exact messages')}</div><div>${ref('diagnostics', 'Diagnostics: every E_ and W_ code and its fix')}</div><div>${ref('trouble#Reporting a problem', 'Reporting a problem')}</div></div></div>
  <div class="door"><div class="q"><span>Looking something up</span>I need a key, a value or a setting</div>
    <div class="go"><div>${ref('card', 'Quick reference card (one page)')}</div><div>${ref('shortcuts', 'Keyboard shortcuts by task')}</div><div>${ref('analyses', 'Every analysis and its setup fields')}</div><div>${ref('dev-passive', 'Every part and its parameters')}</div><div>${ref('files', 'File formats')}</div></div></div>
  <div class="door"><div class="q"><span>Curious</span>I want to understand why</div>
    <div class="go"><div>${ref('concepts', 'How BetterSPICE thinks: live simulation and Simulate')}</div><div>${ref('concepts#When to trust which result', 'When to trust which result')}</div><div>${ref('glossary', 'Glossary')}</div></div></div>
</div>
<div class="howto-find">
  <div><span class="hf">Search</span>Press ${k('Ctrl+F')} in your PDF viewer. The ${ref('glossary', 'glossary')} and the ${ref('tasks', 'task index')} list the words other simulators use too.</div>
  <div><span class="hf">Read the signs</span>Labels on screen are in <b>bold</b>. Keys look like ${k('Ctrl+S')}. Menu paths look like ${m('File', 'Save as')}. What you type looks like <code>4k7</code>.</div>
  <div><span class="hf">Ask the app</span>${k('?')} lists every shortcut. ${k('Ctrl+K')} finds any command or part. ${k('E')} opens 522 example circuits that run as they open.</div>
</div>
`;

// ------------------------------------------------------------------ Quick start
function quickFigure() {
  const R = meta.regions ?? {};
  const W = 1600, H = 1000;
  const marks = [['library', 1, 0.5, 0.3], ['canvas', 2, 0.5, 0.35], ['inspector', 3, 0.5, 0.3], ['dock', 4, 0.35, 0.45], ['simgrp', 5, 0.85, 0.5]]
    .filter(([nm]) => R[nm]).map(([nm, i, fx, fy]) => { const r = R[nm]; return `<span class="pin" style="left:${((r.x + r.w * fx) / W * 100).toFixed(2)}%;top:${((r.y + r.h * fy) / H * 100).toFixed(2)}%">${i}</span>`; }).join('');
  return callout('window', marks, '<b>1</b> library, <b>2</b> canvas, <b>3</b> inspector, <b>4</b> dock with the scope, <b>5</b> Simulate. ' + ref('tour') + ' names every other part of the window.', { alt: 'The BetterSPICE window with five numbered areas: library, canvas, inspector, dock and the Simulate button' });
}
const quickStart = () => `
<div class="kicker">Five minutes · no drawing</div>
<h1 class="h2">Quick start</h1>
<p class="lead">Open a filter that is already built, change one value while it runs, and read its frequency response. You need BetterSPICE installed (${ref('install')}) and nothing else.</p>
${quickFigure()}
<h3>Open a running circuit</h3>
${steps([
  'Start BetterSPICE from the Start menu.' + see('A demonstration circuit opens. The wires are coloured and dots move along them: the circuit is already running.'),
  'Press ' + k('E') + '.' + see('The example browser opens.'),
  'Type <code>rc low</code>, select <b>RC low-pass, 1.6 kHz</b> and press ' + k('Enter') + '.' + see('A new tab opens. The scope at the bottom shows two traces: <b>V in</b>, a 200 Hz sine with a fast 20 kHz ripple on it, and <b>V out</b>, the same slow sine with almost none of the ripple.') + ifsee('Paused at the bottom left of the canvas.', 'Press ' + k('Space') + '.'),
])}
<h3>Change a value while it runs</h3>
${steps([
  'Click the capacitor <b>C1</b>.' + see('The inspector on the right shows C1 with <b>Capacitance</b> 100 nF and a slider under it.'),
  'Drag the <b>Capacitance</b> slider to the right.' + see('V out gets smaller and later, and the last of the ripple disappears. The circuit never stops: the change applies at once.'),
  'Press ' + k('Ctrl+Z') + '.' + see('Capacitance is back to 100 nF. The whole drag was one undo step.'),
])}
<h3>Read the frequency response</h3>
${steps([
  'Press ' + k('F7') + '.' + see('<b>Simulation setup</b> opens on the <b>AC sweep</b> tab. <b>Input source</b> is V1, from 1 Hz to 1 MHz.'),
  'Click <b>Run AC sweep</b>.' + see('The Analysis view shows the Bode plot: flat, then falling 20 dB per decade. The strip above the plot reads <b>−3 dB at 1.59 kHz</b>, which is 1 / (2π × 1 kΩ × 100 nF).') + ifsee('nothing plotted,', 'press ' + k('Ctrl+1') + ' and then ' + k('Ctrl+2') + ' to bring the Analysis view to the front.'),
  'Press ' + k('Ctrl+1') + '.' + see('The schematic is back, still running.'),
])}
${tip('Where next.', `Draw a circuit of your own in ${ref('t1')}. Look up a job in the ${ref('tasks', 'task index')}. If a step did not work, go to ${ref('trouble')}.`)}
`;

export const FRONT = [
  { key: 'start', title: 'Start here', body: startHere },
  { key: 'quick', title: 'Quick start', body: quickStart },
];
