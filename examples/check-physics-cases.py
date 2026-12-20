"""Five finite paper models for docs/17. Python 3.9+, standard library only.

Read only the adjacent H01-H06 fixture. These deliberately small examples
are not an engine, an interpreter for arbitrary rules, or real-world advice.
"""
import json
from pathlib import Path


def check(label, actual, expected):
    if actual != expected:
        raise AssertionError(f"{label}: got {actual!r}, expected {expected!r}")


def move(stock, src, dst, limit, capacity, *, open_path=True):
    """One stock type per ledger. A blocked or full destination leaves the rest at source."""
    if src == dst or min(stock[src], stock[dst], limit, capacity) < 0:
        raise ValueError("invalid transfer")
    if stock[dst] > capacity:
        raise ValueError("already over capacity")
    amount = min(limit, stock[src], capacity - stock[dst]) if open_path else 0
    stock[src] -= amount
    stock[dst] += amount
    return amount


def holds(links, item, anchors):
    """Each edge in these fixtures can independently carry the item."""
    seen, todo = set(), [item]
    while todo:
        here = todo.pop()
        if here in anchors:
            return True
        if here not in seen:
            seen.add(here)
            todo.extend(parent for child, parent in links if child == here)
    return False


def placement(books, support, *, board=True, span=4, max_load=4):
    # span and max_load are given properties, independent of the name of the stand.
    if support is None:
        return "unresolved"
    if board and support != "paired":
        return "no-seat"
    area = span if board else 0
    if 2 * books > area:
        return "no-space"
    if 2 * books + int(board) > max_load:
        return "overload"
    return "stable"


def book_water(intervals, *, initial=2, supply=2):
    water = {"book": initial, "air": 0, "cloud": supply}
    history = [water["book"]]
    for event in intervals:
        if event == "dry":
            move(water, "book", "air", 1, 4)
        elif event == "rain":
            move(water, "cloud", "book", 1, 2)
        else:
            raise ValueError("unknown interval")
        history.append(water["book"])
    check("water accounted", sum(water.values()), initial + supply)
    return history


def easel():
    check("S1 single", placement(1, "paired"), "stable")
    check("S1 second", placement(2, "paired"), "overload")
    check("S1 no board", placement(1, "paired", board=False), "no-space")
    check("S1 slanted back", placement(1, "slope"), "no-seat")
    check("S1 unknown", placement(1, None), "unresolved")
    links = {("book", "board"), ("board", "rack"), ("rack", "floor")}
    check("S1 supported", holds(links, "book", {"floor"}), True)
    links.remove(("board", "rack"))
    check("S1 support lost", holds(links, "book", {"floor"}), False)
    check("S1 floating cycle", holds(links | {("board", "book")}, "book", {"floor"}), False)
    check("S1 dries", book_water(["dry", "dry"]), [2, 1, 0])
    check("S1 rain", book_water(["dry", "rain"]), [2, 1, 2])


def steep(open_intervals):
    # Toy temperature bands, no mixing of liquids with different temperatures.
    solute = {"leaf": 3, "cup": 0}
    warmth = 3
    for contact in open_intervals:
        move(solute, "leaf", "cup", 1, 3, open_path=contact)
        warmth = max(0, warmth - 1)
    return solute["leaf"], solute["cup"], warmth


def tea():
    check("S2 just added", steep([]), (3, 0, 3))
    check("S2 exposed", steep([True, True]), (1, 2, 1))
    check("S2 sealed", steep([False, False]), (3, 0, 1))
    check("S2 removed", steep([True, False]), (2, 1, 1))
    # Divide the homogeneous liquid from the exposed case equally, before further cooling.
    left, dissolved, band = steep([True, True])
    volumes, solute = {"a": 4, "b": 0}, {"a": dissolved, "b": 0}
    part = move(volumes, "a", "b", 2, 2)
    move(solute, "a", "b", dissolved * part // 4, dissolved)
    bands = {k: band for k in volumes if volumes[k]}
    check("S2 divided", (volumes, solute, bands, left + sum(solute.values())),
          ({"a": 2, "b": 2}, {"a": 1, "b": 1}, {"a": 1, "b": 1}, 3))


def leak(sequence, bypass=False):
    # Separate catchments. Each gets one unit per rain. Blocked water goes to the drain.
    water = {"rain": 2 * sequence.count("rain"), "inside": 0, "drain": 0}
    opened = {"a": True, "b": bypass}
    history = []
    for op in sequence:
        if op == "seal-a":
            opened["a"] = False
        elif op == "rain":
            for path in ("a", "b"):
                delivered = move(water, "rain", "inside", 1, 10, open_path=opened[path])
                move(water, "rain", "drain", 1 - delivered, 10)
        else:
            raise ValueError("unknown input")
        history.append(water["inside"])
    check("roof accounted", sum(water.values()), 2 * sequence.count("rain"))
    return history


def roof():
    check("S3 repair first", leak(["seal-a", "rain"]), [0, 0])
    check("S3 repair later", leak(["rain", "seal-a", "rain"]), [1, 1, 1])
    check("S3 bypass", leak(["rain", "seal-a", "rain"], True), [2, 2, 3])
    check("S3 no retroactive fix", leak(["rain", "seal-a"]), [1, 1])


def river(*, slow=True, boat=True, visitors=True, picked=True, sent=True):
    # Fixed inputs from the six paper cases, not character decision logic.
    petals = {"tree": 4, "bend": 0, "loose": 0, "bag": 0}
    move(petals, "tree", "bend" if slow else "loose", 4, 4)
    formed = petals["bend"] >= 2
    seen = visitors and formed
    items = {}
    if seen and picked:
        if move(petals, "bend", "bag", 1, 1):
            items["petal-1"] = ("bend", "bag")
    if visitors and boat:
        move(petals, "bend", "loose", 4, 4)
    visible = petals["bend"] >= 2
    check("S4 petals accounted", sum(petals.values()), 4)
    check("S4 identity index matches bag", len(items), petals["bag"])
    return dict(formed=formed, visibleAt1325=visible, qingxiSaw=seen,
                taoziHeard=seen and sent, taoziSaw=visitors and visible, petals=len(items))


def flowers():
    variants = {"H01": {}, "H02": {"slow": False}, "H03": {"boat": False},
                "H04": {"visitors": False}, "H05": {"sent": False}, "H06": {"picked": False}}
    cases = json.loads(Path(__file__).with_name("hanaikada-cases.json").read_text(encoding="utf-8"))["cases"]
    check("S4 case ids", sorted(c["id"] for c in cases), sorted(variants))
    for case in cases:
        check(case["id"], river(**variants[case["id"]]), case["expect"])


def melt(tied, scarf_id="scarf-1"):
    links = {(scarf_id, "snowman"), ("snowman", "ground")}
    if tied:
        links.add((scarf_id, "branch"))
    anchors = {"ground", "branch"}
    check("S5 before melt", holds(links, scarf_id, anchors), True)
    water = {"snow": 1, "puddle": 0}
    move(water, "snow", "puddle", 1, 1)
    if not water["snow"]:
        links = {edge for edge in links if "snowman" not in edge}
    if not holds(links, scarf_id, anchors):
        # Sole known receiving surface in this particular fixture.
        links.add((scarf_id, "ground"))
    return links, water["puddle"]


def scarf():
    check("S5 loose", melt(False), ({("scarf-1", "ground")}, 1))
    check("S5 tied", melt(True), ({("scarf-1", "branch")}, 1))
    check("S5 distinct scarf", melt(True, "scarf-2"), ({("scarf-2", "branch")}, 1))


def combined():
    # Stipulated single route from outlet A directly to the book. No other surface intercepts it.
    def under_roof(order):
        delivered = leak(order)[-1]
        return book_water(["rain"], initial=1, supply=delivered)[-1]
    check("C1 roof sealed first", under_roof(["seal-a", "rain"]), 1)
    check("C1 roof sealed later", under_roof(["rain", "seal-a"]), 2)


def cause_scope():
    # W1/W2: demonstrate an explicit dependency boundary on a single synthetic rule.
    # No LLM, text inference, or general check of transitive dependencies.
    def ingress(window_open, rain_units):
        water = {"rain": rain_units, "book": 1}
        move(water, "rain", "book", 1, 2, open_path=window_open)
        return water["book"]

    def run(local, declared):
        if declared != {"window_open", "rain_units"}:
            return "unlicensed-input"
        return ingress(**{k: local[k] for k in declared})

    allowed = {"window_open", "rain_units"}
    state = {"window_open": True, "rain_units": 1, "wish": False}
    check("W1 baseline", run(state, allowed), 2)
    state["wish"] = True
    check("W1 wish alone", run(state, allowed), 2)
    check("W1 direct wish as driver", run(state, allowed | {"wish"}), "unlicensed-input")
    state["window_open"] = False
    check("W2 closed in time", run(state, allowed), 1)


def contrasts():
    # One small information-loss witness per axis. No precomputed outcome is part of the input.
    def observe(identity="scarf-1", linked=False, count=1, permeable=True, early=True):
        return (melt(linked, identity)[0], placement(count, "paired"),
                steep([permeable, permeable])[1],
                leak(["seal-a", "rain"] if early else ["rain", "seal-a"])[-1])

    base = dict(identity="scarf-1", linked=False, count=1, permeable=True, early=True)
    for key, other in dict(identity="scarf-2", linked=True, count=2, permeable=False, early=False).items():
        changed = {**base, key: other}
        project = lambda row: {k: v for k, v in row.items() if k != key}
        check("same remaining inputs", project(base), project(changed))
        check("distinguishable before projecting out " + key, observe(**base) != observe(**changed), True)


if __name__ == "__main__":
    for test in (easel, tea, roof, flowers, scarf, combined, cause_scope, contrasts):
        test()
        print("PASS", test.__name__)
    print("Paper models only: S1-S5, H01-H06, C1, W1-W2 and five information-loss witnesses.")
