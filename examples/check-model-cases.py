"""Read-only consistency checks for the six design examples, not an engine or a general validator.

Requires Python 3 and jsonschema with Draft 2020-12. Never opens a network
connection or consumes model credits. Use ordinary Python without -O.
"""

import json
import re
from collections import Counter
from pathlib import Path

from jsonschema import Draft202012Validator as Validator

if not __debug__:
    raise SystemExit("Run without optimization (-O disables required assertions).")

root = Path(__file__).resolve().parents[1]


def unique(pairs):
    assert len(pairs) == len(dict(pairs)), "Duplicate JSON key"
    return dict(pairs)


def load(name):
    return json.loads(
        (root / "examples" / name).read_text(encoding="utf-8"), object_pairs_hook=unique
    )


spec = load("model-replies.schema.json")
Validator.check_schema(spec)
test = Validator(spec)
cases = load("model-tasks.json")
neg = load("model-counterexamples.json")
section = (root / "docs/11-models.md").read_text(encoding="utf-8")
inline = re.findall(r"```json\n(.*?)\n```", section, flags=re.S)
assert len(inline) == 12


def constraint(k, q, r):
    if k == "M1":
        start = 0
        for z in r["parts"]:
            pos = q["text"].find(z["quote"], start)
            if pos < 0 or (z["topic"] is not None and z["topic"] not in q["references"]):
                return False
            start = pos + len(z["quote"])
        return True
    if k == "M2":
        return (
            r["choice"] in q["options"]
            and r["goal"] in q["goals"] + [None]
            and r["object"] in q["objects"] + [None]
            and r["to"] in q["people"] + [None]
            and set(r["basis"]) <= set(q["known"])
            and 1 + len(r["ifGranted"]) <= q["maxSteps"]
            and all(
                z["op"] in q["affordances"]
                and all(z[key] in q["objects"] for key in ("item", "support"))
                for z in r["ifGranted"]
            )
        )
    if k == "M3":
        slots = {z["slot"]: z["allowed"] for z in q["slots"]}
        return (
            len({p["slot"] for p in r["placements"]}) == len(r["placements"])
            and all(p["kind"] in slots.get(p["slot"], []) for p in r["placements"])
            and set(q["required"]) == set(r["preserve"])
            and sum(p["kind"] != "clear" for p in r["placements"]) <= q["maxOccupied"]
        )
    if k == "M4":
        x = r["proposal"]
        return x is None or (
            x["venue"] in q["venues"]
            and x["format"] in q["formats"]
            and x["need"] in q["publicNeeds"]
            and set(x["resources"]) <= set(q["resources"])
            and {"organizer-consent", "venue-free"} <= set(x["requires"])
            and x["expires"] in q["restrictions"]
        )
    if k == "M5":
        # Evidence modality only. Natural language still needs independent review.
        sources = {f["ref"]: f["mode"] for f in q["facts"]}
        return all(
            set(line["basis"]) <= set(sources)
            and (
                line["mode"] not in ["heard", "seen"]
                or any(sources[x] == line["mode"] for x in line["basis"])
            )
            for line in r["lines"]
        )
    if k == "M6":
        refs = {z["ref"]: z["drawable"] for z in q["segments"]}
        return (
            set(r["ordered"]) <= set(refs)
            and len(r["ordered"]) <= q["limit"]
            and r["lead"] in r["ordered"] + [None]
            and (
                r["possibleShot"] is None
                or (r["possibleShot"] in r["ordered"] and refs[r["possibleShot"]])
            )
        )
    raise ValueError(k)


for i, (task, row) in enumerate(cases.items()):
    assert task == "M" + str(1 + i)
    assert [json.loads(s) for s in inline[2 * i : 2 * i + 2]] == [row["input"], row["output"]]
    test.validate({"task": task, "reply": row["output"]})
    assert constraint(task, row["input"], row["output"])
print("PASS: schema, six positive samples, 12 inline JSON blocks agree")

counts = Counter()
for x in neg:
    k = x["task"]
    r = x["reply"]
    actual = (
        "schema-reject"
        if not test.is_valid({"task": k, "reply": r})
        else ("contract-reject" if not constraint(k, cases[k]["input"], r) else "review")
    )
    assert actual == x["expected"], (x, actual)
    counts[actual] += 1
print(counts)
assert counts == {"schema-reject": 6, "contract-reject": 6, "review": 1}
assert neg[-1]["task"] == "M5"
print("M5 question about the boat still needs semantic review as designed")
