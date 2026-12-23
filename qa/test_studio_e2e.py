"""End-to-end browser check for Studio (方案 C).

Runs against a live `npm start` server:
    python qa/test_studio_e2e.py

Covers: initial load, ink drawing + persistence, pen/undo/clear, notes CRUD,
live atom compilation, Windows OCR upload, local text formatting, and starting
a practice session from Studio.
"""
import json
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
ROOT = Path(__file__).resolve().parent
PROJECT = ROOT.parent
OCR_FILE = PROJECT / "tests" / "ocr-probe.png"
STORE_KEY = "beiduofen:v1"

sys.stdout.reconfigure(encoding="utf-8")


def step(text):
    print(f"\n== {text}")


def ok(text):
    print(f"  PASS  {text}")


def snapshot(page):
    return page.evaluate("(key) => JSON.parse(localStorage.getItem(key) || 'null')", STORE_KEY)


def wait_for(page, predicate, description, timeout=30):
    """Poll a Python predicate while allowing the page's timers/events to run."""
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        last = predicate()
        if last:
            return last
        page.wait_for_timeout(120)
    raise AssertionError(f"timed out waiting for {description}; last={last!r}")


def state_note(state, note_id):
    for note in state["notes"]:
        if note["id"] == note_id:
            return note
    raise AssertionError(f"note {note_id} missing")


def wait_state(page, predicate, description, timeout=30):
    def check():
        try:
            current = snapshot(page)
            return current if predicate(current) else None
        except Exception:
            return None

    return wait_for(page, check, description, timeout)


def wait_edit(page, timeout=30):
    page.wait_for_selector("#s-edit-content", timeout=timeout * 1000)


def wait_note_view(page, timeout=30):
    page.wait_for_selector(".s-note-title", timeout=timeout * 1000)


def atom_count_from_bar(page):
    bar = page.locator(".s-start-copy strong").inner_text()
    match = re.search(r"能出\s*(\d+)\s*道题", bar)
    assert match, f"cannot parse atom count from start bar: {bar!r}"
    return int(match.group(1))


def draw_stroke(page, start_fx=0.18, start_fy=0.16, length=150):
    """Scroll the paper just below the sticky bar, then drag on the ink canvas."""
    page.evaluate(
        "() => { const s = document.querySelector('.s-paper-stage');"
        " s.scrollIntoView({ block: 'start' }); window.scrollBy(0, -92); }"
    )
    page.wait_for_timeout(220)
    box = page.locator("#s-ink-canvas").bounding_box()
    assert box, "ink canvas has no box"
    x = box["x"] + box["width"] * start_fx
    y = box["y"] + box["height"] * start_fy
    vh = page.viewport_size["height"]
    assert 80 < y < vh - 30, f"stroke starting point outside viewport: {y}"
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + length * 0.45, y + 24, steps=7)
    page.mouse.move(x + length, y + 8, steps=7)
    page.mouse.up()
    page.wait_for_timeout(150)


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True)
    context = browser.new_context(viewport={"width": 1440, "height": 1000})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(f"PAGEERROR: {e}"))
    page.on("console", lambda m: errors.append(f"CONSOLE {m.type}: {m.text}") if m.type == "error" else None)

    # ------------------------------------------------------------------
    step("1. Fresh Studio loads with seeded notes and no duplicate ids")
    page.goto(BASE + "/studio/", wait_until="networkidle")
    page.wait_for_selector("#s-desk .s-desk-card")
    page.wait_for_function("() => document.querySelector('#s-provider-badge').textContent.includes('Windows')")
    duplicates = page.evaluate(
        """() => {
          const counts = {};
          document.querySelectorAll('[id]').forEach((n) => { counts[n.id] = (counts[n.id] || 0) + 1; });
          return Object.entries(counts).filter(([, n]) => n > 1);
        }"""
    )
    assert duplicates == [], f"duplicate element ids: {duplicates}"
    assert page.locator(".s-note-item").count() == 3
    active = page.locator(".s-note-item.is-active")
    note0_id = active.get_attribute("data-note-id")
    assert "传播学：议程设置" in active.inner_text()
    assert page.locator(".s-note-title").inner_text() == "传播学：议程设置"
    assert atom_count_from_bar(page) == 9
    assert "只刷错题 · 2" in page.locator(".s-start-bar").inner_text()
    assert page.locator("#s-provider-badge").inner_text() == "Windows 本机 OCR · 未配置 AI"
    assert page.locator("#s-prefer-local").is_disabled()
    assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") == 0
    assert page.locator(".s-inline-banner").count() == 0
    state0 = snapshot(page)
    assert len(state0["notes"]) == 3
    assert state0.get("activeSession") is None, "fresh seed should have no active session"
    page.wait_for_timeout(250)
    page.screenshot(path=str(ROOT / "studio-e2e-home.png"), full_page=True)
    ok("studio renders 3 notes, 9 atoms, Windows OCR provider; no duplicate ids")

    # ------------------------------------------------------------------
    step("2. Electronic pen: draw, reload, switch pen/color, undo, clear")
    page.locator('[data-action="ink-toggle"]').click()
    page.wait_for_selector(".s-paper-stage.is-drawing")
    draw_stroke(page, 0.2, 0.18, 150)
    s1 = wait_state(page, lambda s: len(state_note(s, note0_id).get("ink", [])) == 1 and s, "first ink stroke persisted")
    stroke1 = state_note(s1, note0_id)["ink"][0]
    assert stroke1["tool"] == "highlighter", stroke1
    assert stroke1["color"] == "#ffd85a", stroke1
    assert len(stroke1["points"]) >= 3, stroke1["points"][:3]
    assert page.locator('[data-ink-count]').inner_text() == "1 笔批注"
    ok(f"highlighter stroke stored (points={len(stroke1['points'])})")

    page.reload(wait_until="networkidle")
    page.wait_for_selector("#s-desk .s-desk-card")
    assert snapshot(page)["notes"][0].get("ink") is not None
    persisted = state_note(snapshot(page), note0_id)["ink"]
    assert len(persisted) == 1, "ink did not survive reload"
    non_empty_pixels = page.evaluate(
        """() => {
          const c = document.querySelector('#s-ink-canvas');
          if (!c) return -1;
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i]) n += 1;
          return n;
        }"""
    )
    assert non_empty_pixels > 100, f"canvas was not redrawn after reload: alpha pixels={non_empty_pixels}"
    assert page.locator(".s-note-item.is-active").get_attribute("data-note-id") == note0_id
    ok(f"ink persists AND ink canvas redraws after reload ({non_empty_pixels} alpha px)")

    page.locator('[data-action="ink-toggle"]').click()
    page.wait_for_selector(".s-paper-stage.is-drawing")
    page.locator('[data-action="ink-tool"][data-tool="pen"]').click()
    page.locator('[data-action="ink-color"][data-color="#d9513f"]').click()
    assert "is-selected" in page.locator('[data-action="ink-tool"][data-tool="pen"]').get_attribute("class")
    draw_stroke(page, 0.34, 0.24, 130)
    s2 = wait_state(page, lambda s: len(state_note(s, note0_id)["ink"]) == 2 and s, "second ink stroke persisted")
    stroke2 = state_note(s2, note0_id)["ink"][-1]
    assert stroke2["tool"] == "pen" and stroke2["color"] == "#d9513f", stroke2
    assert len(stroke2["points"]) >= 3
    ok(f"red pen stroke stored (points={len(stroke2['points'])})")

    page.locator('[data-action="ink-undo"]').click()
    wait_state(page, lambda s: len(state_note(s, note0_id)["ink"]) == 1, "undo removes last stroke")
    assert page.locator('[data-ink-count]').inner_text() == "1 笔批注"

    page.locator('[data-action="ink-clear"]').click()
    page.wait_for_selector(".modal-backdrop [data-confirm]")
    assert "清空这篇的全部批注" in page.locator("#confirm-title").inner_text()
    page.locator('[data-confirm="no"]').click()
    page.wait_for_selector(".modal-backdrop", state="detached")
    assert len(state_note(snapshot(page), note0_id)["ink"]) == 1

    page.locator('[data-action="ink-clear"]').click()
    page.wait_for_selector(".modal-backdrop [data-confirm]")
    page.locator('[data-confirm="yes"]').click()
    wait_state(page, lambda s: state_note(s, note0_id)["ink"] == [], "clear removes all ink")
    assert page.locator('[data-ink-count]').inner_text() == "0 笔批注"
    assert page.locator('[data-action="ink-undo"]').is_disabled()
    ok("undo works; clear respects cancel and confirmation")

    # ------------------------------------------------------------------
    step("3. Create a note, save, reload and edit with Ctrl+Enter")
    page.evaluate("window.scrollTo(0, 0)")
    page.locator('[data-action="new-note"]').click()
    wait_edit(page)
    assert page.locator(".s-editor-title").inner_text() == "新建笔记"
    title = "测试笔记：睡眠与记忆"
    subject = "实验心理学"
    body = "\n".join(
        [
            "# 睡眠与记忆",
            "",
            "## 核心定义",
            "**睡眠纺锤波**：N2 期出现的 11–16 Hz 脑电波，与记忆巩固有关。==簇状放电==是它的标志。",
            "**慢波睡眠**：以高波幅慢波为主，参与陈述性记忆的巩固。",
            "",
            "## 要点",
            "- 睡眠不是被动休息，而是主动的记忆重播。",
            "- 学习后睡一觉，比通宵更有利于回忆。",
        ]
    )
    page.locator("#s-edit-title").fill(title)
    page.locator("#s-edit-subject").fill(subject)
    page.locator("#s-edit-content").fill(body)
    hint = page.locator("#s-edit-atom-hint").inner_text()
    m = re.search(r"预计可生成\s*(\d+)\s*个考点", hint)
    assert m and int(m.group(1)) >= 2, hint
    planned = int(m.group(1))
    assert str(len(body)) in page.locator("#s-edit-count").inner_text()
    page.locator('[data-action="save-edit"]').click()
    wait_note_view(page)
    s3 = wait_state(page, lambda s: len(s["notes"]) == 4 and s, "new note persisted")
    new_note = next(n for n in s3["notes"] if n["title"] == title)
    assert new_note["subject"] == subject and new_note["content"] == body
    new_id = new_note["id"]
    assert page.locator(".s-note-title").inner_text() == title
    assert atom_count_from_bar(page) == planned
    assert page.locator(".s-note-item.is-active").get_attribute("data-note-id") == new_id
    assert len([k for k in s3["progress"].keys() if k.startswith(new_id + ":")]) == 0
    page.wait_for_timeout(250)
    page.screenshot(path=str(ROOT / "studio-e2e-new-note.png"), full_page=True)
    ok(f"new note saved; compiled {planned} atoms on save")

    page.reload(wait_until="networkidle")
    page.wait_for_selector(".s-note-title")
    assert page.locator(".s-note-title").inner_text() == title
    assert page.locator(".s-note-item.is-active").get_attribute("data-note-id") == new_id
    assert atom_count_from_bar(page) == planned
    ok("selected note and compiled count survive reload")

    page.locator('[data-action="edit-note"]').click()
    wait_edit(page)
    before_hint = page.locator("#s-edit-atom-hint").inner_text()
    page.locator("#s-edit-content").fill(
        body + "\n\n**睡眠剥夺**：总睡眠时间不足，会损害注意与记忆巩固。==前额叶==尤其敏感。"
    )
    after_hint = page.locator("#s-edit-atom-hint").inner_text()
    m2 = re.search(r"预计可生成\s*(\d+)\s*个考点", after_hint)
    assert m2 and int(m2.group(1)) == planned + 1, (before_hint, after_hint)
    page.keyboard.press("Control+Enter")
    wait_note_view(page)
    s4 = wait_state(page, lambda s: "睡眠剥夺" in state_note(s, new_id)["content"], "edited note saved")
    assert state_note(s4, new_id)["content"].endswith("==前额叶==尤其敏感。")
    assert atom_count_from_bar(page) == planned + 1
    ok(f"Ctrl+Enter saved edit; atom count {planned} -> {planned + 1}")

    # Cancel editing leaves no unsaved change.
    page.locator('[data-action="edit-note"]').click()
    wait_edit(page)
    page.locator("#s-edit-title").fill("这不该保存")
    page.locator('[data-action="cancel-edit"]').click()
    page.wait_for_selector(".modal-backdrop [data-confirm]")
    page.locator('[data-confirm="yes"]').click()
    wait_note_view(page)
    assert page.locator(".s-note-title").inner_text() == title
    assert snapshot(page)["notes"][0]["title"] == title
    ok("cancel-edit confirms and discards unsaved changes")

    # ------------------------------------------------------------------
    step("4. Empty-state validation + local text formatting")
    page.evaluate("window.scrollTo(0, 0)")
    page.locator("#s-summarize-btn").click()
    page.wait_for_selector("#s-scan-error:not([hidden])")
    assert "先把散笔记贴进" in page.locator("#s-scan-error").inner_text()
    page.locator("#s-scan-title").fill("文字整理测试")
    source = (
        "睡眠分为快速眼动睡眠和非快速眼动睡眠。\n"
        "记忆巩固：睡眠中海马体会重播白天的经历，帮助把短期记忆转为长期记忆。\n"
        "睡前学习后保证充足睡眠，比熬夜通宵更有利于第二天的回忆。"
    )
    page.locator("#s-source-text").fill(source)
    assert "字" in page.locator("#s-source-count").inner_text()
    page.locator("#s-summarize-btn").click()
    wait_edit(page, timeout=90)
    assert "本机" in page.locator(".s-source-notice").inner_text() or "本地" in page.locator(".s-source-notice").inner_text()
    sum_text = page.locator("#s-edit-content").input_value()
    assert len(sum_text) > 20 and "睡眠" in sum_text, sum_text
    assert page.locator("#s-edit-title").input_value() == "文字整理测试"
    assert page.locator("#s-source-text").input_value() == ""
    assert page.locator(".s-file-item").count() == 0
    page.wait_for_timeout(250)
    page.screenshot(path=str(ROOT / "studio-e2e-summarize-draft.png"), full_page=True)
    page.locator('[data-action="save-edit"]').click()
    wait_note_view(page, timeout=30)
    s5 = wait_state(page, lambda s: len(s["notes"]) == 5 and s, "summarized note created")
    summary_note = next(n for n in s5["notes"] if n["title"] == "文字整理测试")
    sum_atoms = atom_count_from_bar(page)
    assert sum_atoms >= 1
    ok(f"empty state validated; local text formatted into a saved note with {sum_atoms} atoms")

    # ------------------------------------------------------------------
    step("5. Real photo upload -> local Windows OCR -> editable draft -> save")
    page.evaluate("window.scrollTo(0, 0)")
    page.locator("#s-scan-title").fill("OCR 测试：议程设置")
    page.set_input_files("#s-file-input", str(OCR_FILE))
    page.wait_for_selector(".s-file-item img")
    page.wait_for_selector(".s-file-item")
    assert page.locator(".s-file-item").count() == 1
    assert page.locator(".s-file-item img").get_attribute("src").startswith("data:image/")
    ok("image preview appears after choosing a photo")

    page.locator("#s-scan-btn").click()
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        if page.locator("#s-edit-content").count():
            break
        err_visible = page.locator("#s-scan-error").get_attribute("hidden") is None
        if err_visible and page.locator("#s-scan-error").inner_text().strip():
            raise AssertionError("OCR failed: " + page.locator("#s-scan-error").inner_text())
        page.wait_for_timeout(200)
    else:
        raise AssertionError("OCR did not finish within 120s")
    wait_edit(page)
    notice = page.locator(".s-source-notice").inner_text()
    ocr_text = page.locator("#s-edit-content").input_value()
    assert "Windows" in notice, notice
    assert "议程设置" in ocr_text or "议程" in ocr_text, ocr_text[:400]
    assert page.locator("#s-edit-title").input_value() == "OCR 测试：议程设置"
    assert len(ocr_text) > 40
    print(f"  OCR draft length={len(ocr_text)} atom hint={page.locator('#s-edit-atom-hint').inner_text()!r}")
    page.wait_for_timeout(250)
    page.screenshot(path=str(ROOT / "studio-e2e-ocr-draft.png"), full_page=True)
    page.locator('[data-action="save-edit"]').click()
    wait_note_view(page, timeout=30)
    s6 = wait_state(page, lambda s: len(s["notes"]) == 6 and s, "OCR note created")
    ocr_note = next(n for n in s6["notes"] if n["title"] == "OCR 测试：议程设置")
    assert "议程" in ocr_note["content"]
    ok(f"OCR created and saved a note; title/subject={ocr_note['title']}/{ocr_note['subject']}")

    # ------------------------------------------------------------------
    step("6. Delete the temporary edit-test note (cancel then confirm)")
    page.locator('[data-action="select-note"][data-note-id="%s"]' % new_id).click()
    wait_note_view(page)
    assert page.locator(".s-note-title").inner_text() == title
    page.locator('[data-action="delete-note"]').click()
    page.wait_for_selector(".modal-backdrop [data-confirm]")
    assert "删除" in page.locator("#confirm-title").inner_text()
    page.locator('[data-confirm="no"]').click()
    page.wait_for_selector(".modal-backdrop", state="detached")
    assert len(snapshot(page)["notes"]) == 6
    page.locator('[data-action="delete-note"]').click()
    page.wait_for_selector(".modal-backdrop [data-confirm]")
    page.locator('[data-confirm="yes"]').click()
    s7 = wait_state(page, lambda s: len(s["notes"]) == 5 and all(n["id"] != new_id for n in s["notes"]), "note deleted")
    assert not any(k.startswith(new_id + ":") for k in s7["progress"].keys())
    assert page.locator(".s-note-title").count() == 1
    ok("delete confirms, removes note atoms' progress; selection moves to another note")

    # ------------------------------------------------------------------
    step("7. Start a practice group from the selected Studio note")
    page.locator('[data-action="select-note"][data-note-id="%s"]' % note0_id).click()
    wait_note_view(page)
    assert page.locator(".s-note-title").inner_text() == "传播学：议程设置"
    page.locator('[data-action="start-note-practice"]').click()
    page.wait_for_url("**/game/#session", timeout=20000)
    page.wait_for_selector(".g-question-card", timeout=20000)
    s8 = snapshot(page)
    session = s8.get("activeSession")
    assert session and session.get("slots"), "practice did not create a session"
    assert note0_id in session["noteIds"], session["noteIds"]
    assert len(session["slots"]) == 9, len(session["slots"])
    question = page.locator(".g-question-card").inner_text()
    assert "议程设置" in question or "回忆" in question or "填空" in question
    ok(f"Studio launched a {len(session['slots'])}-slot session for note {note0_id}")

    assert not errors, "browser errors: " + json.dumps(errors, ensure_ascii=False)
    ok("no browser console errors or page errors across the whole flow")
    page.wait_for_timeout(350)
    page.screenshot(path=str(ROOT / "studio-e2e-session.png"))
    browser.close()

print("\nSTUDIO E2E PASS")
