# MCU peripherals and the MCU language

The `mcu` part runs a program written in our own small language (engine: `crates/bs-engine/src/devices/ext/mcu_lang.rs`
compiles it, `mcu_run.rs` runs it against the pins). This page lists what microcontrollers commonly have, what
BetterSPICE emulates electrically, and the statement for each. Code tab: select the MCU, open **Code**, pick a template.

## Peripherals

| Peripheral | On real MCUs | In BetterSPICE | Statement |
|---|---|---|---|
| GPIO output | push-pull or open-drain, 10-40 Ω, 4-25 mA | Norton drive from the chip's own VDD / GND pins behind `rout` (25 Ω), edge time `tr` (10 ns); open-drain only pulls low; warns above `imax` (25 mA) for 10 µs, and names a short when the pin sits at the opposite level | `pin LED out`, `pin X out opendrain`, `pin CS out high`; `LED on` / `off` / `toggle`, `LED = x` |
| GPIO input | CMOS levels 0.3 / 0.7 VDD, Schmitt, internal pull-up / pull-down 30-50 kΩ | levels 0.3 / 0.7 of the actual VDD with hysteresis; `pullup` / `pulldown` are `r_pull` (40 kΩ) resistors; every digital pin without a pull has a 1 GΩ keeper to VDD, so an open pin sits at VDD / 2, reads random bits and warns after 1 ms (`W_MCU_PIN`) | `pin BTN in`, `in pullup`, `in pulldown`; read `BTN`, `BTN is low` |
| Edge interrupt | EXTI rising / falling / both | event-located threshold crossing runs the block at the exact instant | `when BTN falls` … `end` (`rises`, `changes`) |
| ADC | 10-12 bit SAR, Vref = VDDA | quantizes the pin voltage against the actual VDD at the instant it is read | `pin POT analog` (`bits 10`); `POT` = volts, `POT.counts` = code |
| DAC | 8-12 bit, buffered | code = round(v / `vdd` · (2^bits − 1)), drives code / 2^bits of the actual VDD behind `rdac` (100 Ω) | `pin OUT dac`; `OUT = 1.2V` |
| PWM (timer output) | edge-aligned, preload register | exact edges on breakpoints; a new duty takes effect at the next period, as with a preload; a complementary pin (timer CHxN with dead-time insertion) is high while the pwm pin is low, both turn-on edges delayed by the dead time, so the two are never high together; duty 0 / 1 hold steady levels with no dead-time notches | `pin FAN pwm 25kHz`; `FAN = 0.5` or `50%`; readout `FAN_duty`; `pin LO complement HI dead 200ns` |
| Timers, periodic interrupt | SysTick, timer update | drift-free periodic block | `every 1ms` … `end` |
| Delay | busy wait / sleep | the block parks until the breakpoint; others keep running | `wait 10ms` |
| UART | 8N1, idle high | TX bit by bit at the baud rate; RX samples mid-bit from the start edge; a low stop bit is a framing error (`W_MCU_BUS`, wrong baud); a floating RX warns | `bus U uart TX RX 115200`; `send U "hi" 10`; `when U gets` … `U.byte`; `read U into x` (waits); to talk to the PC, wire TX / RX crossed to a `chip:usb_uart` bridge (CH340C): what the MCU sends shows in the Console, text typed in the Console input reaches RX |
| I2C master | open-drain SDA / SCL, 100 / 400 kHz, ACK / NACK | quarter-bit timing; lines must rise when released (checked at START and at every SCL high): no pull-up = the transfer fails and `W_MCU_BUS` says to add 2.2-10 kΩ; targets ACK by pulling SDA (SSD1306, digipot `i2c`); NACK sets `.ack = 0` and warns | `bus I i2c SDA SCL 400kHz`; `send I 0x3C 0x00 0xAF`; `read I 0x48 2 into x`; `I.ack` |
| SPI master | mode 0, CS active low | CS low, MOSI set while SCK low, MISO sampled on the rising edge, CS high after the last byte; during reset (DC point) a CS without pull-up floats and warns | `bus S spi SCK MOSI MISO CS 1MHz`; `send S 0x12 0x34 into r`; `read S 2 into r` |
| CAN | bxCAN / FDCAN, 11-bit ids, stuffing, CRC-15, ACK slot | standard data frames bit by bit with stuffing and CRC; receivers destuff, check the CRC and drive the ACK slot; a node waits for 11 recessive bits before sending; works through `can` transceivers (CANH / CANL, 120 Ω terminations) or cross-wired at logic level | `bus C can TX RX 500k`; `send C 0x123 1 2 3`; `when C gets` … `C.id`, `C.len`, `C.byte(k)`; `C.ack` |
| Brown-out / reset | BOR, POR | pins released and the program stopped below `vbor` (1.8 V) and during the DC operating point; it starts again from the top when VDD returns | — |
| Supply current | mA | `idd` (10 mA) from VDD to GND plus every pin's drive current | readouts `idd`, `vdd`, `run` |

Not emulated (listed so nobody looks for them): watchdog, RTC calendar, DMA, input capture, quadrature encoder mode,
sleep modes, USB, Ethernet, I2C / SPI target (slave) mode, CAN arbitration between two senders that start in the
same bit, CAN remote / extended frames, UART parity / 2 stop bits, SPI modes 1-3, I2C clock stretching. ADC triggers
from PWM exist on the Rhai `ctrl` block (DEVICES.md "ctrl peripherals").

## The language

One statement per line; blocks end with `end`; `#` or `//` starts a comment. Names are case-sensitive, keywords are
lower case. Numbers take units: `10ms`, `100us`, `2s`, `25kHz`, `1MHz`, `3.3V`, `4k7`, `50%`, `0x3C`, `0b1010`.
Variables are global, start at 0 and need a value assigned somewhere before they are read.

| Statement | Meaning | Example |
|---|---|---|
| `pin NAME out [opendrain] [high]` | digital output, adds pin NAME to the chip | `pin LED out` |
| `pin NAME in [pullup\|pulldown]` | digital input | `pin BTN in pullup` |
| `pin NAME analog [bits N]` | ADC input (volts) | `pin POT analog bits 10` |
| `pin NAME dac [bits N]` | analog output (volts) | `pin OUT dac` |
| `pin NAME pwm FREQ` | PWM output (duty 0..1) | `pin FAN pwm 25kHz` |
| `pin NAME complement PWMPIN [dead TIME]` | complementary output of a pwm pin declared above it (one per pwm pin): high while PWMPIN is low, with TIME of dead time before each output turns on; it follows PWMPIN's period and duty and cannot be set itself | `pin HI pwm 20kHz` / `pin LO complement HI dead 200ns` |
| `bus NAME uart TX RX [baud]` | UART, pins TX and RX (named as written) | `bus U uart TX RX 9600` |
| `bus NAME i2c SDA SCL [rate]` | I2C master | `bus OLED i2c SDA SCL 400kHz` |
| `bus NAME spi SCK MOSI MISO CS [rate]` | SPI master | `bus D spi SCK MOSI MISO CS 1MHz` |
| `bus NAME can TX RX [rate]` | CAN controller | `bus CAN can TX RX 500k` |
| top-level statements | run once at start, before `loop` | `n = 0` |
| `loop` … `end` | repeats forever; a pass that lets no time go by lasts `tick` (1 ms) | `loop` / `LED toggle` / `wait 1s` / `end` |
| `every TIME` … `end` | periodic block (also `every 1kHz`) | `every 100ms` |
| `when PIN rises\|falls\|changes` … `end` | edge block | `when BTN falls` |
| `when BUS gets` … `end` | received UART byte / CAN frame | `when U gets` |
| `wait TIME` | pause this block (a unit is required) | `wait 10ms` |
| `if C` … `else if C` … `else` … `end` | condition | `if BTN is low` |
| `while C` … `end` | loop while true | `while BTN is high` |
| `repeat N` … `end` | loop N times | `repeat 8` |
| `NAME on\|off\|toggle` | set an output (`high` / `low` too) | `LED on` |
| `NAME = EXPR` | write a pin (level, duty, volts) or set a variable | `FAN = POT / 3.3V` |
| `print ITEMS` | Console line: texts and values | `print "v =" POT` |
| `send BUS ITEMS [into VAR]` | uart: text and bytes; i2c: address then bytes; spi: bytes (into = bytes read); can: id then up to 8 bytes | `send OLED 0x3C 0x40 font "HI"` |
| `read BUS ... into VAR` | uart: next byte (waits); i2c: `ADDR COUNT`; spi: `COUNT` | `read T 0x48 2 into raw` |
| `font "TEXT"` | in a send: 5×7 font column bytes (one blank column per character) | `send OLED 0x3C 0x40 font "OK"` |

Expressions: `+ - * / %`, `& | << >>` (integers), `< > <= >= == !=`, `and or not`, `X is high` / `X is low`,
`( )`, `time` (seconds since start), `true` / `false` / `high` / `low`, functions `min(a, b)` `max(a, b)` `abs(x)`
`clamp(x, lo, hi)` `round(x)` `floor(x)` `map(x, a, b, c, d)`. Reading a pin: digital input 0 / 1, analog input volts,
output its level, pwm its duty, dac its volts. Bus fields: `.byte`, `.byte(k)`, `.len`, `.id`, `.ack`; analog pins
`.counts`. Items in `print` / `send` are separated by spaces; write negative numbers in brackets there: `(-1)`.

Decisions (simplest option): a `send` / `read` blocks its own block until the transfer is done (like a blocking HAL
call); while one block uses a bus, another block's transfer queues; an `every` or `when` block that is still running
when it is due again is skipped; `every` / `when` blocks run before `loop` at the same instant (interrupts first);
bytes are `round(value) & 0xFF`; reading a variable that is never assigned is a compile error.

Errors name the line and say what to write, e.g. `U1 line 3 col 3: FAN is a pwm pin; write FAN = 0.5 for 50 % duty`,
`line 4: wait 10 needs a unit: write wait 10ms or wait 10s`. Circuit mistakes are warnings with the fix:
`W_MCU_PIN` (floating input, over-current, shorted output), `W_MCU_BUS` (missing I2C pull-up, NACK, framing error,
floating SPI CS, unacknowledged CAN frame).

## Pins on the schematic

The generic `mcu` symbol shows VDD (top), GND (bottom) and the declared pins in declaration order: inputs (`in`,
`analog`, UART RX, SPI MISO, CAN RX) on the left, the rest on the right. Editing the code re-draws the chip; wires
stay on the pins that keep their name. On a preset (ATmega328P, ATtiny85, STM32F103) the declared names must be pin
names of the chip (`pin PB5 out`). A program with `fn name(...)` is the old Rhai ctrl API (`pinmap` maps its
channels), so old circuits keep working.

## Parameters

`vdd` (3.3 V: DAC full scale), `rout` (25 Ω), `tr` (10 ns), `r_pull` (40 kΩ), `rdac` (100 Ω), `imax` (25 mA),
`tick` (1 ms), `vbor` (1.8 V), `idd` (10 mA).

## Examples

`examples/digital-control/`: `mcu-blink`, `mcu-button-led`, `mcu-pot-pwm-fan`, `mcu-uart-two-mcus`, `mcu-i2c-oled`,
`mcu-can-two-nodes`, `mcu-i2c-rtc-clock` (sources: `examples/_src/46-mcu.mjs`). The `chip` variants `eeprom` (24C02), `spi_flash` (W25Q) and `rtc` (DS1307) answer the I2C / SPI masters, and so do the configurable register-map targets `i2c_dev` (address `addr`, write the register pointer then read or write) and `spi_dev` (command byte: bit 7 = read, bits 6..0 the register) (DEVICES_EXT.md `chip`).
