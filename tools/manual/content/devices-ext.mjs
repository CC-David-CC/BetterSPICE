// The extended device library, grouped into chapters.
import { relays, switches, opto, thermal, freq, motors, audio } from './devices-ext-a.mjs';
import { sensors, leds, powerIcs, protection, tline } from './devices-ext-b.mjs';
import { digitalExt, iface, board, controllers } from './devices-ext-c.mjs';

const intro = s => `<p>${s} The parameter tables use the same columns as ${'{{ref:dev-passive}}'}. Every part has labelled fields with units in the inspector and in All parameters, and the live stimulus of a sensor (light, temperature, field, strain, distance, load) is its main field, first in the list, with a slider range that fits it. A field that shows <i>auto</i> takes a value derived from other parameters until you type one (for example the must-operate voltage of a relay is 0.75 of its coil voltage). Clear it to go back. A variant placed from the library starts with its own typical values, such as 1 kΩ for a Pt1000 or 1.2 V dropout for an AMS1117. A part placed from the library can start with its own values, and a part made with the Part Wizard takes them from its datasheet fields (${'{{ref:templates}}'}).</p>`;
export const other = () => intro('Relays, switches and buttons, motors and actuators, buzzers and speakers.') + relays() + switches() + motors() + audio();
export const sensorsCh = () => intro('Optocouplers, thermal parts, crystals and oscillators, light and field sensors, LED assemblies, displays and lamps.') + opto() + thermal() + freq() + sensors() + leds();
export const power = () => intro('Regulator, converter, charger and driver ICs with their real pins, controller ICs, and protection parts.') + powerIcs() + controllers() + protection();
export const boardCh = () => intro('Batteries and supercapacitors, board parts, analog building blocks, sensor modules and RF parts.') + board();
export const ifaceCh = () => intro('Level translators, bus transceivers, isolators, analog switches, microcontrollers, memory and display chips.') + iface();
export { tline, digitalExt };
export const chips = ifaceCh;
