import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
ROOT = Path(__file__).resolve().parent
sys.stdout.reconfigure(encoding="utf-8")


def dump(label, value):
    print(f"{label}: {json.dumps(value, ensure_ascii=False)}")


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True)
    for label, viewport, mobile in [
        ("mobile", {"width": 390, "height": 844}, True),
        ("tablet", {"width": 768, "height": 1024}, True),
    ]:
        context = browser.new_context(
            viewport=viewport,
            is_mobile=mobile,
            has_touch=mobile,
            device_scale_factor=1,
        )
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(f"PAGEERROR: {e}"))
        page.on(
            "console",
            lambda m: errors.append(f"CONSOLE {m.type}: {m.text}") if m.type == "error" else None,
        )
        page.goto(BASE + "/studio/", wait_until="networkidle")
        page.wait_for_selector("#s-desk .s-desk-card")
        page.wait_for_timeout(450)

        dump(label + ".home.scroll", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
        dump(label + ".home.height", page.evaluate("document.documentElement.scrollHeight"))
        dump(label + ".home.grid", page.evaluate("getComputedStyle(document.querySelector('.s-workspace')).gridTemplateColumns"))
        dump(label + ".home.notes.overflow", page.evaluate("(() => { const e=document.querySelector('.s-note-list'); return e ? e.scrollWidth - e.clientWidth : null })()"))
        dump(label + ".home.nav", page.locator(".s-top-inner").inner_text().replace("\n", " | "))
        dump(label + ".home.viewport-shot", True)
        page.screenshot(path=str(ROOT / f"studio-{label}-home-viewport.png"), full_page=False)
        page.screenshot(path=str(ROOT / f"studio-{label}-home.png"), full_page=True)

        page.locator('[data-action="edit-note"]').click()
        page.wait_for_selector("#s-edit-content")
        page.wait_for_timeout(350)
        dump(label + ".editor.scroll", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
        dump(label + ".editor.height", page.evaluate("document.documentElement.scrollHeight"))
        dump(label + ".editor.form.width", page.evaluate("document.querySelector('#s-edit-content').getBoundingClientRect().width"))
        page.screenshot(path=str(ROOT / f"studio-{label}-editor-viewport.png"), full_page=False)
        page.screenshot(path=str(ROOT / f"studio-{label}-editor.png"), full_page=True)

        page.locator('[data-action="cancel-edit"]').click()
        page.wait_for_selector("#s-desk .s-desk-card")
        page.wait_for_timeout(200)

        # The scan panel is the longest column on phones; confirm the file input remains reachable.
        dump(label + ".scan.in.page", page.evaluate("document.querySelector('#s-dropzone').getBoundingClientRect().bottom <= document.documentElement.scrollHeight"))
        dump(label + ".errors", errors)
        context.close()

    browser.close()
