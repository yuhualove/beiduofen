"""End-to-end browser test for major / subject scope across all three modes.

Run against a live server on 127.0.0.1:4173:
    python qa/test_scope_e2e.py

Desktop flow:
  majors (计算机类, 数据结构 only) -> game home -> 7-slot game group
  -> minors? no: switch to 医学类 (both subjects) -> confirm dropping the live group
  -> studio sees 2 notes -> lite sees 2 notes -> start a 10-slot lite group
  -> switch to 新闻传播学类 (新闻学 only) -> confirm -> lite sees 1 note
  -> reload persists -> clear scope -> all loaded notes return.

Mobile flow (390x844, touch):
  majors -> cs -> sheet -> game/lite/studio; no horizontal overflow, no console errors.
"""
import json
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
ROOT = Path(__file__).resolve().parent
sys.stdout.reconfigure(encoding="utf-8")


def log(label, value=""):
    print(f"  {label}: {value}" if value != "" else f"  {label}")


def state_of(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('beiduofen:v1') || 'null')")


def no_overflow(page, label):
    metrics = page.evaluate(
        "() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth, height: document.documentElement.scrollHeight })"
    )
    assert metrics["scroll"] <= metrics["inner"], f"{label}: horizontal overflow {metrics}"
    return metrics


def accept_switch_confirm(page):
    page.wait_for_selector('.modal-backdrop [data-confirm="yes"]', timeout=5000)
    title = page.locator("#confirm-title").inner_text()
    assert "切换复习范围" in title, title
    page.locator('.modal-backdrop [data-confirm="yes"]').click()


def main():
    report = {"errors": [], "checks": 0}
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        page = context.new_page()
        page.on("pageerror", lambda e: report["errors"].append(f"PAGEERROR: {e}"))
        page.on(
            "console",
            lambda m: report["errors"].append(f"CONSOLE {m.type}: {m.text}")
            if m.type == "error"
            else None,
        )

        print("\n== 1. Choose 计算机类 / 数据结构 only, land on the game")
        page.goto(BASE + "/majors/", wait_until="networkidle")
        page.wait_for_selector(".mj-major")
        assert page.locator(".mj-major").count() == 8
        no_overflow(page, "majors desktop")
        page.locator('.mj-major[data-major-id="cs"]').click()
        assert page.locator("#mj-go-label").inner_text().startswith("去海马冲刺营")
        assert "2 门" in page.locator("#mj-go-label").inner_text()
        page.locator('input[name="mj-subjects"][value="计算机网络"]').uncheck()
        page.wait_for_function("document.querySelector('#mj-go-label').textContent.includes('1 门')")
        assert page.locator("#mj-picked-atoms").inner_text() == "7"
        page.locator("#mj-go").click()
        page.wait_for_url(re.compile(r"/game/"))
        page.wait_for_selector(".g-scope-bar")
        assert "计算机 · 数据结构" in page.locator(".g-scope-name").inner_text()
        assert page.locator(".g-scope-link").get_attribute("href") == "/majors/?from=game"
        st = state_of(page)
        assert st["profile"] == {"majorId": "cs", "subjects": ["数据结构"]}, st["profile"]
        assert st["majorsLoaded"] == ["cs"]
        assert len(st["notes"]) == 5
        page.screenshot(path=str(ROOT / "scope-game-home.png"), full_page=True)
        page.locator('[data-action="start-smart"]').first.click()
        page.wait_for_selector(".g-question-card")
        st = state_of(page)
        slots = st["activeSession"]["slots"]
        assert len(slots) == 7, len(slots)
        assert all(slot["atomId"].startswith("major_note_data_structures:") for slot in slots)
        report["checks"] += 1
        print("  PASS  cs scope -> 7-slot game group, all atoms from 数据结构")

        print("\n== 2. Switch to 医学类 while a game group is live; confirm and drop it")
        assert state_of(page)["activeSession"]["phase"] == "question"
        page.goto(BASE + "/majors/?from=studio", wait_until="networkidle")
        page.locator('.mj-major[data-major-id="medicine"]').click()
        boxes = page.locator('input[name="mj-subjects"]')
        assert [boxes.nth(i).get_attribute("value") for i in range(boxes.count())] == ["生理学", "医学免疫学"]
        assert all(boxes.nth(i).is_checked() for i in range(boxes.count()))
        page.locator("#mj-go").click()
        accept_switch_confirm(page)
        page.wait_for_url(re.compile(r"/studio/"))
        page.wait_for_selector(".s-scope-bar")
        assert page.locator(".s-scope-name").inner_text() == "医学 · 生理学 / 医学免疫学"
        assert page.locator(".s-note-item").count() == 2
        assert "生理学" in page.locator(".s-note-title").inner_text()
        assert state_of(page)["activeSession"] is None
        st = state_of(page)
        assert st["profile"] == {"majorId": "medicine", "subjects": ["生理学", "医学免疫学"]}
        assert "medicine" in st["majorsLoaded"] and "cs" in st["majorsLoaded"]
        assert len(st["notes"]) == 6
        no_overflow(page, "studio scoped")
        page.screenshot(path=str(ROOT / "scope-studio-home.png"), full_page=True)
        report["checks"] += 1
        print("  PASS  switching scope confirmed, dropped the live group, studio shows 2 notes")

        print("\n== 3. Lite shares the medicine scope and launches only allowed atoms")
        page.goto(BASE + "/lite/", wait_until="networkidle")
        page.wait_for_selector(".lite-scope-bar")
        assert page.locator(".lite-scope-name").inner_text() == "医学 · 生理学 / 医学免疫学"
        assert page.locator(".lite-scope-link").get_attribute("href") == "/majors/?from=lite"
        assert page.locator(".note-row").count() == 2
        box_title = page.locator(".lite-note-panel .lite-panel-title, .lite-note-panel h2, .lite-note-panel .lite-count").first
        no_overflow(page, "lite scoped")
        page.screenshot(path=str(ROOT / "scope-lite-home.png"), full_page=True)
        page.locator('[data-action="start-smart"]').first.click()
        page.wait_for_selector(".question-card")
        st = state_of(page)
        slots = st["activeSession"]["slots"]
        allowed_prefixes = ("seed_note_2:", "major_note_immunology:")
        assert len(slots) == 10, len(slots)
        assert all(slot["atomId"].startswith(allowed_prefixes) for slot in slots), slots[0]["atomId"]
        report["checks"] += 1
        print("  PASS  lite shows 2 notes and its 10 slots stay inside the scope")

        print("\n== 4. Switch to 新闻传播学类 / 新闻学 only, land back on lite, reload persists")
        page.goto(BASE + "/majors/?from=lite", wait_until="networkidle")
        page.locator('.mj-major[data-major-id="media"]').click()
        page.locator('input[name="mj-subjects"][value="传播学"]').uncheck()
        assert page.locator("#mj-picked-atoms").inner_text() == "7"
        page.locator("#mj-go").click()
        accept_switch_confirm(page)
        page.wait_for_url(re.compile(r"/lite/"))
        page.wait_for_selector(".lite-scope-bar")
        assert page.locator(".lite-scope-name").inner_text() == "新传 · 新闻学"
        assert page.locator(".note-row").count() == 1
        assert "新闻学" in page.locator(".note-row").inner_text()
        st = state_of(page)
        assert st["activeSession"] is None
        assert st["profile"] == {"majorId": "media", "subjects": ["新闻学"]}
        assert st["majorsLoaded"] == ["cs", "medicine", "media"]
        assert len(st["notes"]) == 7
        page.reload(wait_until="networkidle")
        page.wait_for_selector(".lite-scope-bar")
        assert page.locator(".lite-scope-name").inner_text() == "新传 · 新闻学"
        assert page.locator(".note-row").count() == 1
        page.screenshot(path=str(ROOT / "scope-lite-journalism.png"), full_page=True)
        report["checks"] += 1
        print("  PASS  second switch + reload keeps new scope; 1 note visible")

        print("\n== 5. Clear the scope and confirm all loaded notes return")
        page.locator(".lite-scope-link").click()
        page.wait_for_url(re.compile(r"/majors/"))
        page.locator('[data-action="skip"]:visible').first.click()
        page.wait_for_url(re.compile(r"/lite/"))
        page.wait_for_selector(".lite-intro")
        st = state_of(page)
        assert st["profile"] == {"majorId": None, "subjects": []}
        assert st["activeSession"] is None
        assert page.locator(".note-row").count() == len(st["notes"]) == 7
        no_overflow(page, "lite cleared scope")
        report["checks"] += 1
        print("  PASS  clear scope returns to all 7 loaded notes")

        print("\n== 6. Mobile 390x844: sheet, three scoped pages, no horizontal overflow")
        mobile = browser.new_context(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            device_scale_factor=1,
        )
        m = mobile.new_page()
        m.on("pageerror", lambda e: report["errors"].append(f"MOBILE PAGEERROR: {e}"))
        m.on(
            "console",
            lambda msg: report["errors"].append(f"MOBILE CONSOLE {msg.type}: {msg.text}")
            if msg.type == "error"
            else None,
        )
        m.goto(BASE + "/majors/", wait_until="networkidle")
        m.wait_for_selector(".mj-major")
        no_overflow(m, "majors mobile")
        m.locator('.mj-major[data-major-id="cs"]').click()
        m.wait_for_selector("#mj-picker:not([inert])")
        m.wait_for_selector("#mj-go:visible")
        assert m.evaluate("document.body.classList.contains('mj-body') && document.body.classList.contains('sheet-open')")
        box = m.locator("#mj-go").bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, box
        m.locator("#mj-go").click()
        m.wait_for_url(re.compile(r"/game/"))
        m.wait_for_selector(".g-scope-bar")
        no_overflow(m, "game mobile scoped")
        assert "计算机 · 数据结构 / 计算机网络" in m.locator(".g-scope-name").inner_text()
        m.screenshot(path=str(ROOT / "scope-mobile-game.png"), full_page=True)

        m.goto(BASE + "/lite/", wait_until="networkidle")
        m.wait_for_selector(".lite-scope-bar")
        no_overflow(m, "lite mobile scoped")
        assert "数据结构 / 计算机网络" in m.locator(".lite-scope-name").inner_text()
        assert m.locator(".note-row").count() == 2
        m.screenshot(path=str(ROOT / "scope-mobile-lite.png"), full_page=True)

        m.goto(BASE + "/studio/", wait_until="networkidle")
        m.wait_for_selector(".s-scope-bar")
        no_overflow(m, "studio mobile scoped")
        assert "数据结构 / 计算机网络" in m.locator(".s-scope-name").inner_text()
        assert m.locator(".s-note-item").count() == 2
        m.screenshot(path=str(ROOT / "scope-mobile-studio.png"), full_page=True)
        report["checks"] += 1
        print("  PASS  390px: sheet go button in viewport; game/lite/studio no overflow")

        mobile.close()
        context.close()
        browser.close()

    assert not report["errors"], report["errors"]
    print(f"\nSCOPE E2E PASS ({report['checks']} main checks, console/page errors: 0)")


if __name__ == "__main__":
    main()
