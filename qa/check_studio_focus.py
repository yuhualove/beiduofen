import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8")


def dump(label, value):
    print(f"{label}: {json.dumps(value, ensure_ascii=False)}")


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    page.goto("http://127.0.0.1:4173/studio/", wait_until="networkidle")
    page.wait_for_selector("#s-desk .s-desk-card")
    state = "document.activeElement ? (document.activeElement.id || document.activeElement.className || document.activeElement.tagName) : null"
    skip = "document.querySelector('.skip-link').matches(':focus')"
    xf = "getComputedStyle(document.querySelector('.skip-link')).transform"
    dump("initial.active", page.evaluate(state))
    dump("initial.skipFocus", page.evaluate(skip))
    dump("initial.skipTransform", page.evaluate(xf))

    page.fill("#s-source-text", "睡眠分为快速眼动睡眠和非快速眼动睡眠。\n\n**记忆巩固**：睡眠中海马体会重播白天的经历，帮助把短期记忆转为长期记忆。")
    page.fill("#s-scan-title", "文字整理测试")
    page.click("#s-summarize-btn")
    page.wait_for_selector("#s-edit-content")
    page.wait_for_timeout(500)
    dump("after.active", page.evaluate(state))
    dump("after.skipFocus", page.evaluate(skip))
    dump("after.skipTransform", page.evaluate(xf))
    dump("after.scrollY", page.evaluate("window.scrollY"))
    page.wait_for_timeout(900)
    dump("settled.skipFocus", page.evaluate(skip))
    dump("settled.skipTransform", page.evaluate(xf))
    dump("settled.scrollY", page.evaluate("window.scrollY"))
    page.screenshot(path=str(Path(__file__).with_name("studio-focus-check.png")), full_page=False)
    browser.close()
