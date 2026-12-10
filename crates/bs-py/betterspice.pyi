"""Type stubs for the betterspice extension module (Python API for the BetterSPICE circuit simulator).

The module runs the native BetterSPICE engine only. A circuit with a vendor model (a subckt, or a part with a
vendor file through lib / modelId) is refused with BspiceError code E_MODEL; run that circuit with `bspice` or the
app's Simulate, which run vendor models in ngspice.

Result arrays are numpy arrays, float64 (complex128 for an AC response); they are read-only, so an in-place edit
raises ValueError instead of changing the run.
"""

from typing import Any, Dict, Iterator, List, Optional, Sequence, Tuple, Union

import numpy as np
from numpy.typing import NDArray

__version__: str

class Diag:
    """One engine diagnostic."""

    severity: str
    code: str
    message: str
    fix: str
    parts: List[str]
    at: List[Tuple[int, int]]
    time: Optional[float]
    apply: Optional[Dict[str, Any]]
    def to_json(self) -> Dict[str, Any]: ...

class BspiceError(Exception):
    """An engine, document or parameter failure: the code, the one-sentence message, the fix and every diagnostic."""

    code: str
    message: str
    fix: str
    diags: List[Diag]

class Measurement:
    """One measured row: the value, its unit and the PASS / FAIL verdict against its min / max limits."""

    name: str
    kind: str
    value: Optional[float]
    unit: str
    passed: Optional[bool]
    min: Optional[float]
    max: Optional[float]
    note: Optional[str]
    def to_json(self) -> Dict[str, Any]: ...

class Measurements:
    """The answer of one measure call: the rows, the overall verdict and the Fourier guard warnings."""

    results: List[Measurement]
    all_pass: bool
    diags: List[Diag]
    def __len__(self) -> int: ...
    def __iter__(self) -> Iterator[Measurement]: ...
    def __getitem__(self, key: Union[str, int]) -> Measurement: ...
    def to_json(self) -> Dict[str, Any]: ...

class ApplyResult:
    """What one apply call changed."""

    applied: bool
    summary: str
    added: List[str]
    steps: List[str]
    def to_json(self) -> Dict[str, Any]: ...

class Result:
    """One finished run: op, tran, dc or ac data plus its warnings."""

    analysis: str
    time: Optional[NDArray[np.float64]]
    freq: Optional[NDArray[np.float64]]
    x: Optional[NDArray[np.float64]]
    x_name: str
    names: List[str]
    diags: List[Diag]
    def __getitem__(self, name: str) -> Union[float, NDArray[np.float64], NDArray[np.complex128], Tuple[NDArray[np.float64], NDArray[np.float64]]]:
        """A signal or a waveform-math expression.

        An operating point: V(OUT), a bare net name, I(R1) (the current into the part's first pin), @M1[rpm].
        A transient or DC sweep: an exact series name first, then the engine's waveform math (ddt, integ, avg, rms,
        db, V(A,B), arithmetic, xy).

        An AC sweep: an exact series name gives the complex response (complex128, rebuilt from the engine's magnitude
        in dB and phase in degrees). Any other name is evaluated over each series' magnitude in dB, which is the CLI's
        get_waveform rule: db(V(OUT)) is the identity, and arithmetic runs over the same columns. The time operators
        (ddt, integ, avg, rms) need a time axis, so an AC result refuses them with E_PARAM. xy(...) returns a tuple of
        two float64 arrays; every other name one array.
        """
    def get(self, name: str, default: Any = None) -> Any: ...
    def measure(self, defs: Optional[Sequence[Dict[str, Any]]] = None) -> Measurements: ...
    def to_json(self) -> Dict[str, Any]: ...

class Circuit:
    """A .bsc document plus the path its sheet files resolve against. Build one with load() or from_json()."""

    @classmethod
    def load(cls, path: str) -> Circuit: ...
    @classmethod
    def from_json(cls, text: Union[str, Dict[str, Any]]) -> Circuit: ...
    def apply(self, ops: Sequence[Dict[str, Any]]) -> ApplyResult: ...
    def op(self) -> Result: ...
    def tran(self, stop: Optional[float] = None, step: Optional[float] = None, method: Optional[str] = None, predictor: bool = False) -> Result: ...
    def ac(self, source: Optional[str] = None, fstart: float = 1.0, fstop: float = 1e6, ppd: float = 20.0) -> Result: ...
    def dc(self, source: Optional[str] = None, start: Optional[float] = None, stop: Optional[float] = None, step: Optional[float] = None) -> Result: ...
    def measure(self, defs: Optional[Sequence[Dict[str, Any]]] = None) -> Measurements: ...
    def export_spice(self) -> str: ...
    def to_json(self) -> str: ...
    def save(self, path: Optional[str] = None) -> None: ...
    def summary(self) -> Dict[str, Any]: ...
    @property
    def diags(self) -> List[Diag]: ...
    @property
    def name(self) -> str: ...
    @property
    def path(self) -> Optional[str]: ...
