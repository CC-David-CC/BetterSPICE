#!/bin/sh
# Agent W: re-read everything fetched so far and rebuild the picker files (each run leaves valid JSON; run it whenever a batch landed).
cd "$(dirname "$0")" || exit 1
export PYTHONIOENCODING=utf-8
python parse_wurth.py && python parse_tdk.py | head -1 && python parse_opamp_ds.py && python build_inductors.py | head -2 && python build_opamps.py | head -1
python -c "import json;[json.load(open('../../ui/public/catalog/picker/%s.json'%n,encoding='utf-8')) for n in ('inductors','opamps')];print('valid JSON')"
