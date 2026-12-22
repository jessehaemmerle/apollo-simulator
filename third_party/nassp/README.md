# NASSP scenario excerpt

`Apollo-11-PDI-T-15m.eagle.scn` is cut from a scenario of
[NASSP](https://github.com/orbiternassp/nassp), the Project Apollo add-on for the
Orbiter space flight simulator:

    Scenarios/Project Apollo - NASSP/Apollo - Mission Scenarios/Apollo 11/Apollo 11 - 10 - PDI T-15m.scn

at commit `a38b8bfcafc593bedafa455ad7788dd07ee502f4`. NASSP is free software under the GNU
General Public License, version 2 (`NASSP-LICENSE.txt` in that repository); this excerpt
stays under that licence.

The scenario holds Eagle and Columbia fifteen minutes before powered descent initiation.
Eagle's guidance computer is in program 63 with the request to manoeuvre to the burn
attitude on the display (flashing V50 N18).

## What was kept

Only lines of the vessel `Eagle`, in their original order, with the line ends changed from
CRLF to LF:

- the `BEGIN_ENVIRONMENT` block (date of the scenario);
- the vessel header: position, velocity, attitude, masses, mission time;
- `INERTIAL_DATA`, `DSKY`, `AGC` (the complete state of the yaAGC emulator: erasable
  memory, channels, CPU flags) and `IMU`;
- from `PANELSWITCHES`, the 25 switches and circuit breakers that concern the computer,
  the engine, the radars and the controls;
- `LEM_RR`, `LEM_LR`, `DPSPROPELLANT`, `DPS`, the two `DPSGIMBALACTUATOR` blocks, `DECA`,
  both `RCSPROPELLANT` blocks and `ATCA`.

Everything else was left out: Columbia and the other vessels, the abort guidance computer,
the electrical and environmental systems, the remaining panel switches, the Orbiter MFD
states.

`tools/build-padload.mjs` turns the excerpt into `roms/Luminary099.pdi.json`.
