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

    page.goto(BASE + "/game/", wait_until="networkidle")
    page.wait_for_selector(".g-page-home")
    dump("title", page.title())
    dump("home h1", page.locator("h1").first.inner_text())
    dump("home error count", len(errors))
    dump("home overflow", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
    dump("home height", page.evaluate("document.documentElement.scrollHeight"))
    page.screenshot(path=str(ROOT / "game-home.png"), full_page=True)

    page.locator('.g-nav a[href="#path"]').click()
    page.wait_for_selector(".g-page-path")
    dump("path h1", page.locator("h1").first.inner_text())
    dump("trail nodes", page.locator(".g-trail-node").count())
    dump("path overflow", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
    page.screenshot(path=str(ROOT / "game-path.png"), full_page=True)

    node = page.locator(".g-trail-node").first
    dump("first node", node.inner_text())
    node.click()
    page.wait_for_selector(".g-trail-detail")
    dump("detail", page.locator(".g-trail-detail").inner_text()[:200])

    page.locator('.g-nav a[href="#wrong"]').click()
    page.wait_for_selector(".g-page-wrong")
    dump("wrong hero", page.locator(".g-wrong-hero h2").inner_text())
    dump("wrong overflow", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
    page.screenshot(path=str(ROOT / "game-wrong.png"), full_page=True)

    page.locator('.g-nav a[href="#me"]').click()
    page.wait_for_selector(".g-page-me")
    dump("me h1", page.locator("h1").first.inner_text())
    dump("me overflow", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
    page.screenshot(path=str(ROOT / "game-me.png"), full_page=True)

    page.locator('.g-nav a[href="#today"]').click()
    page.wait_for_selector(".g-page-home")
    page.locator('[data-action="start-smart"]').first.click()
    page.wait_for_selector(".g-session")
    dump("view", page.evaluate("document.body.dataset.view"))
    dump("question prompt", page.locator("#question-prompt").inner_text())
    dump("question type", page.locator(".g-type-chip").inner_text())
    dump("input count", page.locator("#answer-input").count())
    dump("session overflow", page.evaluate("document.documentElement.scrollWidth - window.innerWidth"))
    page.screenshot(path=str(ROOT / "game-question.png"), full_page=True)

    dump("errors final", errors)
    browser.close()
