"""Mobile-width visual and overflow check for the game mode."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
ROOT = Path(__file__).resolve().parent
sys.stdout.reconfigure(encoding="utf-8")


def check(page, label):
    m = page.evaluate(
        "() => ({w: window.innerWidth, doc: document.documentElement.scrollWidth,"
        " body: document.body.scrollWidth, h: document.documentElement.scrollHeight})"
    )
    m["label"] = label
    m["overflow"] = m["doc"] - m["w"]
    print(json.dumps(m, ensure_ascii=False))
    assert m["overflow"] <= 1, m
    return m


def snap(page, name, full=True):
    page.wait_for_timeout(380)
    page.screenshot(path=str(ROOT / name), full_page=full)


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True)
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=1
    )
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(f"PAGEERROR: {e}"))
    page.on("console", lambda m: errors.append(f"CONSOLE {m.type}: {m.text}") if m.type == "error" else None)

    page.goto(BASE + "/game/", wait_until="networkidle")
    page.wait_for_selector(".g-page-home")
    check(page, "home")
    snap(page, "game-mobile-home.png")

    page.locator('a[href="#path"]:visible').first.click()
    page.wait_for_selector(".g-page-path")
    check(page, "path")
    snap(page, "game-mobile-path.png")
    # A path node opens the detail panel while staying in the same page.
    page.locator(".g-trail-node").first.click()
    page.wait_for_selector(".g-trail-detail")
    snap(page, "game-mobile-path-focus.png")

    page.locator('a[href="#wrong"]:visible').first.click()
    page.wait_for_selector(".g-page-wrong")
    check(page, "wrong")
    snap(page, "game-mobile-wrong.png")

    page.locator('a[href="#me"]:visible').first.click()
    page.wait_for_selector(".g-page-me")
    check(page, "me")
    snap(page, "game-mobile-me.png")

    page.locator('a[href="#today"]:visible').first.click()
    page.wait_for_selector(".g-page-home")
    page.locator('[data-action="start-smart"]').first.click()
    page.wait_for_selector(".g-session")
    page.wait_for_selector(".g-question-card")
    check(page, "question")
    snap(page, "game-mobile-question.png")
    page.locator("#answer-input").fill("先写下我记得的关键词。")
    page.locator('form[data-form="short-draft"] button[type="submit"]').click()
    page.wait_for_selector(".g-rate-actions")
    check(page, "reveal")
    snap(page, "game-mobile-reveal.png")

    page.locator('[data-action="rate-short"][data-rate="got"]').click()
    page.wait_for_selector(".g-feedback")
    check(page, "feedback")
    snap(page, "game-mobile-feedback.png")

    page.locator('[data-action="next"]').click()
    page.wait_for_selector(".g-question-card")
    check(page, "next question")

    print("mobile errors:", json.dumps(errors, ensure_ascii=False))
    assert errors == [], errors
    print("GAME MOBILE PASS")
    browser.close()
