// J6 group E: the node tests of this group's ports (see ../js-fallback-j6.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JsEngine, wasm, noWasm, P, doc, example, jsRun, wasmRun, at, worstAt, assertClose, rising, falling, since, withSet, VT } from './harness.mjs';
