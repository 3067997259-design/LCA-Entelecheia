"""Independent structural checks on the published fixtures. No producer imports."""
import hashlib
import json
from pathlib import Path
from jsonschema import Draft202012Validator

root = Path(__file__).resolve().parents[1]
base = root / "contracts" / "v1"


def unique(items):
    assert len(dict(items)) == len(items)
    return dict(items)


def read(name):
    return json.loads((base / name).read_text("utf-8"), object_pairs_hook=unique)


if not __debug__:
    raise RuntimeError("Assertions required")
req, res = [Draft202012Validator(read(name + ".schema.json")) for name in ("request", "result")]
for schema in req, res:
    schema.check_schema(schema.schema)
fixtures = read("vectors.json")
ids = {v["id"] for v in fixtures}
assert len(ids) == len(fixtures)
for op in ("advance", "input", "context", "attempt", "delivery", "page"):
    for case in ("ok", "reject", "repeat"):
        assert op + "-" + case in ids
assert {"id-conflict", "stale-epoch", "recipient-changed", "source-retired",
        "delivery-unknown", "index-lag", "version-incompatible"} <= ids
for v in fixtures:
    for step in v["setup"]:
        req.validate(step["request"])
    if v["id"] == "version-incompatible":
        assert not req.is_valid(v["request"])
    else:
        req.validate(v["request"])
    res.validate(v["expected"])
    assert v["request"]["op"] == v["expected"]["op"]
    assert (v["expected"]["data"] is None) == (v["expected"]["status"] in ("rejected", "unavailable"))
s = read("synthetic.json")
assert s["externalCalls"] == 0
assert hashlib.sha256((root / s["blind"]["file"]).read_bytes()).hexdigest() == s["blind"]["sha256"]
assert all(x["wire"] in ids for x in s["spring"]["variants"].values())
assert len(s["spring"]["timeline"]) == 8
print("PASS", len(ids), "vectors, schemas, versions, blind digest and timeline")
