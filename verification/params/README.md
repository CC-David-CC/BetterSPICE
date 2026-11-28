# Parameter checks (`verification/params/`)

Circuits with `.verify.json` sidecars that check the parameters of particular parts against ngspice, among them 555
timers, comparators, references, regulators, ferrites and varistors. The format is the same as in
[verification/circuits](../circuits/README.md).

Run them with `bspice verify verification/params`.
