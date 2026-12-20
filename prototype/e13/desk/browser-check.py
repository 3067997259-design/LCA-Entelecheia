"""Standalone local browser regression. Optional, not needed to run the desk.
Use Python with the existing Playwright package and a local Chromium executable.
"""
from pathlib import Path
from subprocess import Popen, PIPE
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
import argparse
import hashlib
import json
import re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT = ROOT / "runs" / "desk"
PLAN = json.loads((HERE / "expectations.json").read_text(encoding="utf-8"))
if not __debug__:
    raise RuntimeError("Do not disable assertions")
parser = argparse.ArgumentParser()
parser.add_argument("--browser", required=True, type=Path)
args = parser.parse_args()
if not args.browser.is_file():
    raise ValueError("Provide a local Chromium executable")
OUT.mkdir(parents=True, exist_ok=True)
proof = {"plan": PLAN["revision"], "widths": [], "steps": [], "pageRequests": {}, "errors": []}
blocked = []
server = Popen(["node", str(HERE / "server.cjs")], cwd=ROOT, stdout=PIPE, encoding="utf-8")
try:
    base = server.stdout.readline().strip()
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+/", base)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=str(args.browser), args=[
            "--disable-background-networking", "--disable-component-update",
            "--disable-default-apps", "--no-first-run", "--disable-sync",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"
        ])
        proof["chromium"] = browser.version
        context = browser.new_context(service_workers="block", accept_downloads=True,
                                      viewport={"width":1440, "height":970})
        context.set_default_timeout(10000)

        def guard(route):
            url = route.request.url
            if url.startswith(base):
                path = urlsplit(url).path
                count = proof["pageRequests"]
                count[path] = count.get(path, 0) + 1
                route.continue_()
            elif url.startswith("blob:" + base):
                route.continue_()
            else:
                blocked.append("external")
                route.abort()

        context.route("**/*", guard)
        page = context.new_page()
        page.on("pageerror", lambda e: proof["errors"].append(type(e).__name__))
        page.goto(base)
        get = page.locator

        def status(text):
            get("#feedback").filter(has_text=text).wait_for()

        def export():
            with page.expect_download() as waiting:
                get("#export").click()
            job = waiting.value
            data = job.path().read_bytes()
            obj = json.loads(data)
            assert set(obj) == {"format", "attempts", "pages"}
            assert obj["format"] == PLAN["revision"]
            for word in ("study", "audit", '"check"', "never-on-screen", "actionMemory", "dialogueMemory", "fixedWire",
                         "hidden", "privatePlan", "apiKey", "endpoint", "http://", "贝壳", "浅蓝色", "整理个人"):
                assert word not in data.decode("utf-8")
            return obj

        def check_width(n, phase):
            page.set_viewport_size({"width":n, "height":960})
            measured = page.evaluate("""() => ({
              width:document.documentElement.scrollWidth,
              clipped:[...document.querySelectorAll('button,h1,h2,li,.pair,.cell,footer,figcaption,td,th')]
                .filter(e=>!e.hidden && e.scrollWidth>e.clientWidth+1).map(e=>e.id||e.tagName)
            })""")
            proof["widths"].append({"phase":phase, "requested":n, **measured})
            assert measured["width"] <= n and not measured["clipped"], measured
            if n in (320,1440):
                page.screenshot(path=str(OUT / (phase + "-" + str(n) + ".png")), full_page=True)

        assert get("#export").is_disabled() and get("#clear").is_disabled()
        assert get("#arm-00").get_attribute("aria-pressed") == "true"
        for width in PLAN["widths"]:
            check_width(width, "empty")
        get("#arm-11").click()
        get("#one").click()
        status("完成 1 组")
        assert [x["arm"] for x in export()["pages"]] == ["11"]
        proof["steps"].append("single-11")
        get("#all").click()
        get("#cancel").click()
        status("已取消")
        before = export()
        assert before["attempts"][-1]["state"] == "cancelled"
        assert "11" in [x["arm"] for x in before["pages"]]
        proof["steps"].append("cancel-retain")
        get("#all").click()
        status("完成 4 组")
        exported = export()
        assert exported["attempts"][-4:] == [{"arm":a,"state":"stopped"} for a in PLAN["arms"]]
        assert [x["arm"] for x in exported["pages"]] == PLAN["arms"]
        assert len(set(row["firstInputSha256"] for row in exported["pages"])) == 1
        proof["results"] = []
        for row in exported["pages"]:
            arm = row["arm"]
            get("#arm-" + arm).click()
            assert get("#arm-" + arm).get_attribute("aria-pressed") == "true"
            get("#open").click()
            assert get("#rounds li").count() == row["metrics"]["valid"]
            assert get("#rounds li").first.locator(".number").inner_text() == str(row["prefix"] + 1)
            flags = get("#checkpoint dd").all_text_contents()[-2:]
            assert flags == ["可定位" if v else "未提供" for v in PLAN["visible"][arm]]
            get("#fixed").click()
            assert get("#rounds li").count() == row["prefix"]
            assert "超载" in get("#rounds li").nth(8).inner_text()
            assert "已读有据" in get("#rounds li").last.inner_text()
            proof["results"].append({"arm":arm,"flags":flags,"eligible":row["metrics"]["eligible"],
                                     "valid":row["metrics"]["valid"],"end":row["summary"]["end"]})
        get("#open").click()
        assert get("#pairs").inner_text().count("第 13 轮") == 2
        assert get("#pairs").inner_text().count("第 15 轮") == 2
        proof["steps"].append("four-results-two-phases-four-pairs")
        for width in PLAN["widths"]:
            check_width(width, "full")
        get("#metrics summary").click()
        get("#tally summary").click()
        for width in PLAN["widths"]:
            check_width(width, "expanded")
        values = get("#tally tr").all()
        assert [r.inner_text() for r in values[0].locator("th").all()][1:] == PLAN["arms"]
        for row, field in [(2, "eligible"), (3, "valid"), (4, "samePreconditionBlocks"),
                           (5, "changedConditionRetry"), (6, "duplicateQuestion"),
                           (7, "wrongSpeaker"), (8, "continuation"), (9, "reroute"),
                           (10, "silence"), (11, "fulfilled"), (12, "delayedIntervals"),
                           (13, "elapsedIntervals"), (17, "wireBytes")]:
            assert [int(t) for t in values[row].locator("td").all_inner_texts()] == [
                r["metrics"][field] for r in exported["pages"]]
        proof["steps"].append("metric-table-matches-download")
        other = context.new_page()
        other.goto(base)
        assert other.locator("#export").is_disabled()
        other.close()
        assert export() == exported
        proof["steps"].append("fresh-tab-isolation")
        # Return a synthetic service failure without starting an experiment for that arm.
        get("#arm-01").click()
        failed = []
        def inject_failure(route):
            failed.append("01")
            route.fulfill(status=503, body="never-on-screen")
        page.route("**/run/01", inject_failure)
        get("#all").click()
        status("未取得有效结果")
        after = export()
        assert failed == ["01"]
        assert after["attempts"][len(exported["attempts"]):] == [
            {"arm":"00","state":"stopped"}, {"arm":"10","state":"stopped"}, {"arm":"01","state":"unavailable"}]
        assert after["pages"][2:] == exported["pages"][2:]
        assert "never-on-screen" not in page.locator("body").inner_text()
        assert "前局" in get("#c4-arm").inner_text()
        assert get("#pairs").inner_text().count("暂不比较") == 2
        assert get("#tally td.absent").count() == 17
        proof["steps"].append("redact-and-stop-on-failure-no-stale-comparison")
        page.unroute("**/run/01", inject_failure)
        get("#all").click()
        get("#clear").click()
        status("已清空")
        assert get("#export").is_disabled()
        get("#arm-01").click()
        get("#one").click()
        status("完成 1 组")
        assert [x["arm"] for x in export()["pages"]] == ["01"]
        proof["steps"].append("cancel-clear-new-arm")
        page.reload()
        assert get("#export").is_disabled()
        assert not blocked and not proof["errors"]
        proof["steps"].append("reload-empty")
        proof["externalPageRequests"] = len(blocked)
        proof["sha256"] = {x:hashlib.sha256((HERE / x).read_bytes()).hexdigest()
                           for x in ("index.html","desk.css","desk.js","server.cjs","runner.cjs",
                                     "projection.cjs","expectations.json","browser-check.py","desk.test.cjs",
                                     "../people/experiment.cjs","../people/plan.json","../people/actor-policy.cjs")}
        proof["success"] = True
        context.close()
        browser.close()
finally:
    if server.poll() is None:
        server.terminate()
        server.wait(timeout=10)
    file = "browser.json" if proof.get("success") else "browser-failed.json"
    (OUT / file).write_text(json.dumps(proof, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps(proof, ensure_ascii=False, indent=2))
