"""Readability + link probe for the generated documentation site."""
import json
import sys
from pathlib import Path
from urllib.parse import unquote

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
OUT = Path(__file__).resolve().parent
sys.stdout.reconfigure(encoding="utf-8")

PAGES = [
    ("docs", "/docs/", "docs-desktop.png", "docs-mobile.png"),
    ("acceptance", "/docs/acceptance.html", "docs-acceptance.png", "docs-acceptance-mobile.png"),
]


def probe(page, label):
    metrics = page.evaluate(
        """() => {
          const links = [...document.querySelectorAll('.doc-toc a[href^="#"]')];
          const broken = links.filter(a => !document.getElementById(decodeURIComponent(a.hash.slice(1)))).map(a => a.getAttribute('href'));
          const anchors = [...document.querySelectorAll('.doc-article [id]')].length;
          const wide = [...document.querySelectorAll('.doc-article pre, .doc-table-wrap')].filter(e => e.scrollWidth > e.clientWidth + 1).length;
          const active = document.querySelector('.doc-route a.is-active')?.textContent?.trim() || '';
          return {
            title: document.title,
            h1: document.querySelector('.doc-hero h1')?.textContent?.trim(),
            meta: [...document.querySelectorAll('.doc-meta span')].map(e => e.textContent.trim()),
            tocLinks: links.length,
            brokenToc: broken,
            anchors,
            internalScrollAreas: wide,
            activeNav: active,
            scrollWidth: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            h2: [...document.querySelectorAll('.doc-article h2')].slice(0, 5).map(e => e.textContent.trim()),
            topHeight: Math.round(document.querySelector('.doc-top')?.getBoundingClientRect().height || 0),
            tocHeight: Math.round(document.querySelector('.doc-toc')?.getBoundingClientRect().height || 0),
            paperWidth: Math.round(document.querySelector('.doc-paper')?.getBoundingClientRect().width || 0),
            bodyFont: getComputedStyle(document.querySelector('.doc-article')).fontSize,
          };
        }"""
    )
    print(label + " " + json.dumps(metrics, ensure_ascii=False))
    assert metrics["scrollWidth"] == 0, (label, metrics["scrollWidth"])
    assert not metrics["brokenToc"], (label, metrics["brokenToc"])
    assert metrics["tocLinks"] > 3 and metrics["anchors"] > 8, metrics
    return metrics


def main():
    all_errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        for key, path, desk_file, mob_file in PAGES:
            for kind, viewport, shot in (
                ("desktop", {"width": 1440, "height": 1000}, desk_file),
                ("mobile", {"width": 390, "height": 844}, mob_file),
            ):
                context = browser.new_context(viewport=viewport)
                page = context.new_page()
                errors = []
                page.on("pageerror", lambda e: errors.append(f"PAGEERROR: {e}"))
                page.on("console", lambda m: errors.append(f"CONSOLE {m.type}: {m.text}") if m.type == "error" else None)
                page.goto(BASE + path, wait_until="networkidle")
                page.wait_for_selector(".doc-article")
                probe(page, f"{key}.{kind}")
                page.screenshot(path=str(OUT / shot), full_page=True)
                assert not errors, (key, kind, errors)
                all_errors.extend(errors)
                context.close()
        browser.close()

    # Click-through checks: in-page TOC, top navigation, download/back links.
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        page.goto(BASE + "/docs/", wait_until="networkidle")
        toc_href = page.locator(".doc-toc a[href^='#']").nth(4).get_attribute("href")
        page.locator(f'.doc-toc a[href="{toc_href}"]').click()
        page.wait_for_function("() => window.scrollY > 100", timeout=3000)
        y = page.evaluate("window.scrollY")
        assert y > 100, y
        landed_hash = page.evaluate("location.hash")
        assert unquote(landed_hash) == unquote(toc_href), (toc_href, landed_hash)
        print("toc.click", toc_href, "scrollY", y)
        page.goto(BASE + "/docs/", wait_until="networkidle")
        print("doc.actions", page.locator(".doc-actions a").all_inner_texts())
        assert page.locator(".doc-actions a").count() >= 1
        acceptance_link = page.locator(".doc-actions a", has_text="验收报告").first
        print("acceptance.href", acceptance_link.get_attribute("href"))
        acceptance_link.click()
        page.wait_for_load_state("networkidle")
        assert page.url.endswith("/docs/acceptance.html"), page.url
        assert "验收报告" in page.locator(".doc-hero h1").inner_text()
        print("acceptance.link", page.url)
        page.goto(BASE + "/docs/", wait_until="networkidle")
        page.locator(".doc-route a[href='/']").click()
        page.wait_for_load_state("networkidle")
        assert page.url.rstrip("/") == BASE, page.url
        print("nav.home", page.url)
        browser.close()
    print("DOCS PROBE PASS", all_errors)


if __name__ == "__main__":
    main()
