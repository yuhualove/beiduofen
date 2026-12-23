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
    context = browser.new_context(viewport={"width": 1440, "height": 1000})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(f"PAGEERROR: {e}"))
    page.on("console", lambda m: errors.append(f"CONSOLE {m.type}: {m.text}") if m.type == "error" else None)

    page.goto(BASE + "/studio/", wait_until="networkidle")
    page.wait_for_selector("#s-desk .s-desk-card")
    page.wait_for_timeout(350)
    dump("title", page.title())
    dump("h1", page.locator("h1").first.inner_text())
    dump("note items", page.locator(".s-note-item").count())
    dump("selected note", page.locator(".s-note-item.is-active .s-note-item-title").inner_text())
    dump("desk title", page.locator(".s-note-title").inner_text())
    dump("start bar", page.locator(".s-start-bar").inner_text())
    dump("provider", page.locator("#s-provider-badge").inner_text())
    dump("ink toolbar", page.locator(".s-ink-toolbar").inner_text())
    dump("banners", page.locator(".s-inline-banner").count())
    dump("overflow", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
    dump("height", page.evaluate("document.documentElement.scrollHeight"))
    dump("errors", errors)
    page.screenshot(path=str(ROOT / "studio-home.png"), full_page=True)

    page.locator('[data-action="edit-note"]').click()
    page.wait_for_selector("#s-edit-content")
    dump("editor title", page.locator(".s-editor-title").inner_text())
    dump("editor content length", page.locator("#s-edit-content").input_value().__len__())
    dump("editor atom hint", page.locator("#s-edit-atom-hint").inner_text())
    page.wait_for_timeout(300)
    page.screenshot(path=str(ROOT / "studio-editor.png"), full_page=True)

    browser.close()
