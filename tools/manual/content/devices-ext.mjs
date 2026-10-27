// The extended device library, grouped into chapters.
import { relays, switches, opto, thermal, freq, motors, audio } from './devices-ext-a.mjs';
import { sensors, leds, powerIcs, protection, tline } from './devices-ext-b.mjs';
import { digitalExt, iface, board, controllers } from './devices-ext-c.mjs';

const intro = s => `<p>${s} The parameter tables use the same columns as ${'{{ref:dev-passive}}'}. A part placed from the library can start with its own values, and a part made with the Part Wizard takes them from its datasheet fields (${'{{ref:templates}}'}).</p>`;
export const other = () => intro('Relays, switches and buttons, motors and actuators, buzzers and speakers.') + relays() + switches() + motors() + audio();
export const sensorsCh = () => intro('Optocouplers, thermal parts, crystals and oscillators, light and field sensors, LED assemblies, displays and lamps.') + opto() + thermal() + freq() + sensors() + leds();
export const power = () => intro('Regulator, converter, charger and driver ICs with their real pins, controller ICs, and protection parts.') + powerIcs() + controllers() + protection();
export const boardCh = () => intro('Batteries and supercapacitors, board parts, analog building blocks, sensor modules and RF parts.') + board();
export const ifaceCh = () => intro('Level translators, bus transceivers, isolators, analog switches, microcontrollers and placeholder ICs.') + iface();
export { tline, digitalExt };
export const chips = ifaceCh;
