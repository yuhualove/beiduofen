"""End-to-end browser test for 方案 A (极速模式 / 纯享刷题).

Runs against a live `npm start` server:
    python qa/test_lite_e2e.py

Flow: fresh 10-slot group -> make 2 mistakes in round 1 -> wrong-only retry
(round 2, 1 more mistake) -> final retry (round 3) -> complete -> home.
Checks real DOM, localStorage, answer types, variant rotation and console errors.
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
ROOT = Path(__file__).resolve().parent
sys.stdout.reconfigure(encoding="utf-8")


def log(label, value):
    print(f"{label}: {json.dumps(value, ensure_ascii=False)}")


SNAPSHOT_JS = """
async () => {
  const s = JSON.parse(localStorage.getItem('beiduofen:v1') || 'null');
  if (!s) return { state: null, session: null };
  const ses = s.activeSession || null;
  const summary = {
    user: {
      xp: s.user?.xp,
      totalCompleted: s.user?.totalCompleted,
      streak: s.user?.streak,
    },
    daily: s.daily,
    activeSession: ses ? {
      phase: ses.phase,
      round: ses.round,
      total: ses.slots?.length || 0,
      cleared: ses.slots?.filter((slot) => slot.cleared).length || 0,
      pending: ses.pending?.length || 0,
      retryQueue: ses.retryQueue?.length || 0,
      earnedXP: ses.earnedXP || 0,
      bonusXP: ses.bonusXP || 0,
      stats: ses.stats || null,
      current: ses.current || null,
    } : null,
  };
  summary.session = summary.activeSession;
  if (ses && (ses.phase === 'question' || ses.phase === 'feedback') && ses.current) {
    const slot = ses.slots[ses.current.slotIndex];
    const mod = await import('/js/core/compiler.js');
    let atom = null;
    for (const note of s.notes) {
      atom = mod.compileNote(note).find((item) => item.id === slot?.atomId);
      if (atom) break;
    }
    const variant = atom?.variants.find((v) => v.id === ses.current.variantId);
    summary.question = {
      atomId: slot?.atomId,
      variantId: ses.current.variantId,
      type: variant?.type,
      answer: variant?.answer,
      prompt: variant?.prompt,
      title: atom?.title,
      usedVariantIds: slot?.usedVariantIds || [],
      lastAnswer: ses.lastAnswer || null,
      phase: ses.phase,
    };
  }
  return summary;
}
"""


def snapshot(page):
    return page.evaluate(SNAPSHOT_JS)


def wait_state(page, predicate, timeout=5000):
    page.wait_for_function(
        """(predicate) => {
          const s = JSON.parse(localStorage.getItem('beiduofen:v1') || 'null');
          const ses = s?.activeSession || null;
          const ctx = { phase: ses?.phase || null, round: ses?.round || 0,
            current: ses?.current || null };
          return (new Function('ctx', 'return ' + predicate))(ctx);
        }""",
        arg=predicate,
        timeout=timeout,
    )


def main():
    report = {"questions": [], "rounds": {}, "errors": []}
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 1000})
        page = context.new_page()
        page.on("pageerror", lambda e: report["errors"].append(f"PAGEERROR: {e}"))
        page.on("console", lambda m: report["errors"].append(f"CONSOLE {m.type}: {m.text}") if m.type == "error" else None)

        page.goto(BASE + "/lite/", wait_until="networkidle")
        page.evaluate("localStorage.removeItem('beiduofen:v1')")
        page.reload(wait_until="networkidle")
        page.wait_for_selector(".lite-intro")
        assert page.locator('[data-action="start-smart"]').count() == 1
        page.locator('[data-action="start-smart"]').click()
        wait_state(page, "ctx.phase === 'question'")
        page.wait_for_selector(".question-card")

        first = snapshot(page)
        assert first["session"] and first["session"]["total"] == 10, first["session"]
        assert first["session"]["pending"] == 9 and first["session"]["retryQueue"] == 0
        assert first["session"]["current"] is not None
        # Reload in the middle of the first question: state and question survive.
        before_reload = snapshot(page)
        page.reload(wait_until="networkidle")
        page.wait_for_selector(".question-card")
        after_reload = snapshot(page)
        assert after_reload["session"]["phase"] == "question"
        assert after_reload["question"]["variantId"] == before_reload["question"]["variantId"]
        assert after_reload["question"]["atomId"] == before_reload["question"]["atomId"]

        wrong_budget = {1: 2, 2: 1, 3: 0}
        wrong_made = {1: 0, 2: 0, 3: 0}
        seen_rounds = set()

        for _ in range(110):
            snap = snapshot(page)
            ses = snap["session"]
            if ses is None or ses["phase"] == "complete":
                break
            phase = ses["phase"]
            round_no = ses["round"]

            if phase == "round_complete":
                page.wait_for_selector(".lite-report")
                if round_no not in seen_rounds:
                    seen_rounds.add(round_no)
                    report["rounds"][round_no] = {
                        "total": ses["total"],
                        "cleared": ses["cleared"],
                        "retryQueue": ses["retryQueue"],
                        "heading": page.locator("#round-title").inner_text(),
                        "rowCount": page.locator(".report-item").count(),
                    }
                page.locator('[data-action="retry-round"]').click()
                wait_state(page, f"ctx.phase === 'question' && ctx.round === {round_no + 1}")
                page.wait_for_selector(".question-card")
                continue

            if phase == "feedback":
                page.wait_for_selector(".feedback")
                page.locator('[data-action="next"]').click()
                page.wait_for_function(
                    "() => { const s=JSON.parse(localStorage.getItem('beiduofen:v1')); return s.activeSession.phase !== 'feedback'; }"
                )
                continue

            if phase != "question":
                raise AssertionError(f"unexpected session phase: {phase}")

            page.wait_for_selector(".question-card")
            q = snap["question"]
            assert q and q["type"] in ("short", "cloze"), q
            q["round"] = round_no
            q["questionNumber"] = len(report["questions"]) + 1
            assert page.locator("#answer-input").count() == 1
            assert page.locator("#question-prompt").inner_text() == q["prompt"]
            report["questions"].append({
                "round": round_no, "type": q["type"], "variantId": q["variantId"],
                "atomId": q["atomId"], "title": q["title"], "prompt": q["prompt"],
            })

            do_wrong = wrong_budget.get(round_no, 0) > 0
            if do_wrong:
                wrong_budget[round_no] -= 1
                wrong_made[round_no] += 1

            if q["type"] == "short":
                page.locator("#answer-input").fill("我记得一点，但还不能完整说出来。")
                page.locator('form[data-form="short-draft"] button[type="submit"]').click()
                page.wait_for_selector(".short-reveal")
                if do_wrong:
                    page.locator('[data-action="rate-short"][data-rate="almost"]').click()
                else:
                    page.locator('[data-action="rate-short"][data-rate="got"]').click()
            else:
                wrong_answer = "一个故意写错、不能得分的答案"
                page.locator("#answer-input").fill((wrong_answer if do_wrong else q["answer"]) or "")
                page.locator('form[data-form="cloze"] button[type="submit"]').click()

            page.wait_for_selector(".feedback")
            after = snapshot(page)
            last = after["question"]["lastAnswer"] if after.get("question") else None
            assert last is not None, after
            assert bool(last.get("correct")) == (not do_wrong), last
            feedback_text = page.locator(".feedback").inner_text()
            if q["type"] == "short":
                if do_wrong:
                    # A failed self-rating shows the learner's own draft back to them.
                    assert "我记得一点，但还不能完整说出来。" in feedback_text, feedback_text
                    assert "没记住" in feedback_text and "almost" not in feedback_text
                else:
                    assert "记住了" in feedback_text, feedback_text
            elif do_wrong:
                assert "你写的是：一个故意写错、不能得分的答案" in feedback_text
            entry = report["questions"][-1]
            entry["correct"] = bool(last.get("correct"))
            entry["wasFirstTry"] = bool(last.get("wasFirstTry"))
            entry["xpEarned"] = last.get("xpEarned")

        final_snap = snapshot(page)
        assert final_snap["session"] and final_snap["session"]["phase"] == "complete", final_snap
        page.wait_for_selector(".lite-complete")
        report["beforeArchive"] = final_snap["session"]
        report["completeTitle"] = page.locator("#complete-title").inner_text()
        report["completeLead"] = page.locator(".complete-lead").inner_text()
        page.wait_for_timeout(500)
        page.screenshot(path=str(ROOT / "lite-e2e-complete.png"), full_page=True)

        assert len(report["questions"]) == 13, len(report["questions"])
        assert [q["round"] for q in report["questions"]].count(1) == 10
        assert [q["round"] for q in report["questions"]].count(2) == 2
        assert [q["round"] for q in report["questions"]].count(3) == 1
        assert wrong_made == {1: 2, 2: 1, 3: 0}, wrong_made
        assert report["rounds"][1]["cleared"] == 8 and report["rounds"][1]["retryQueue"] == 2
        assert report["rounds"][1]["rowCount"] == 2
        assert report["rounds"][2]["cleared"] == 9 and report["rounds"][2]["retryQueue"] == 1
        assert report["rounds"][2]["rowCount"] == 1
        assert report["beforeArchive"]["cleared"] == 10
        assert report["beforeArchive"]["retryQueue"] == 0
        assert report["beforeArchive"]["stats"]["wrong"] == 3
        assert report["beforeArchive"]["stats"]["firstTryCorrect"] == 8
        assert report["beforeArchive"]["earnedXP"] > 0

        # Any atom that returns in a retry must receive a new variant.
        by_atom = {}
        for q in report["questions"]:
            by_atom.setdefault(q["atomId"], []).append(q["variantId"])
        for atom_id, variants in by_atom.items():
            assert len(variants) == len(set(variants)), (atom_id, variants)
        types_by_round = {
            r: [q["type"] for q in report["questions"] if q["round"] == r] for r in (1, 2, 3)
        }
        assert any(q["type"] == "cloze" for q in report["questions"]), "cloze form was not exercised"

        before_xp = final_snap["user"]["xp"]
        page.locator('[data-action="home"]').click()
        page.wait_for_selector(".lite-intro")
        archived = snapshot(page)
        assert archived["session"] is None
        assert archived["user"]["xp"] == before_xp
        assert archived["user"]["totalCompleted"] == final_snap["user"]["totalCompleted"]
        assert final_snap["user"]["totalCompleted"] == first["user"]["totalCompleted"] + 1

        assert report["errors"] == [], report["errors"]
        log("question types by round", {str(k): v for k, v in types_by_round.items()})
        log("rounds", report["rounds"])
        log("beforeArchive", report["beforeArchive"])
        log("afterArchive user/daily", {"user": archived["user"], "daily": archived["daily"]})
        log("completeTitle", report["completeTitle"])
        print("LITE E2E PASS")
        browser.close()


if __name__ == "__main__":
    main()
