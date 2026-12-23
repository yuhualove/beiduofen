"""End-to-end browser test for the 海马冲刺营 game mode.

Run after `node server/server.mjs` is listening on 127.0.0.1:4173:
    python qa/test_game_e2e.py

It answers the first round with two deliberate misses, misses one retry, then
clears the final retry. This exercises: short recall -> self grading -> cloze ->
round report -> wrong-only retry -> variant change -> completion -> archive.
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
    user: { xp: s.user?.xp, totalCompleted: s.user?.totalCompleted, streak: s.user?.streak },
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

        page.goto(BASE + "/game/", wait_until="networkidle")
        page.wait_for_selector(".g-page-home")
        page.locator('[data-action="start-smart"]').first.click()
        wait_state(page, "ctx.phase === 'question'")
        page.wait_for_selector(".g-question-card")

        wrong_budget = {1: 2, 2: 1, 3: 0}
        wrong_made = {1: 0, 2: 0, 3: 0}
        round_sizes = {1: 10, 2: 2, 3: 1}
        seen_rounds = set()
        captured_feedback = set()

        for _ in range(100):
            snap = snapshot(page)
            ses = snap["session"]
            if ses is None or ses["phase"] == "complete":
                break
            phase = ses["phase"]
            round_no = ses["round"]

            if phase == "round_complete":
                page.wait_for_selector(".g-report")
                if round_no not in seen_rounds:
                    seen_rounds.add(round_no)
                    report["rounds"][round_no] = {
                        "total": ses["total"],
                        "cleared": ses["cleared"],
                        "retryQueue": ses["retryQueue"],
                        "reportHeading": page.locator("#g-round-title").inner_text(),
                        "rowCount": page.locator(".g-report-row").count(),
                    }
                    if round_no == 1:
                        page.wait_for_timeout(400)
                        page.screenshot(path=str(ROOT / "game-report.png"), full_page=True)
                page.locator('[data-action="retry-round"]').click()
                wait_state(page, f"ctx.phase === 'question' && ctx.round === {round_no + 1}")
                page.wait_for_selector(".g-question-card")
                continue

            if phase == "feedback":
                page.wait_for_selector(".g-feedback")
                page.locator('[data-action="next"]').click()
                # Wait for the state to leave feedback. The DOM will follow synchronously.
                page.wait_for_function(
                    "() => { const s=JSON.parse(localStorage.getItem('beiduofen:v1')); return s.activeSession.phase !== 'feedback'; }"
                )
                continue

            if phase != "question":
                raise AssertionError(f"unexpected session phase: {phase}")

            page.wait_for_selector(".g-question-card")
            q = snap["question"]
            assert q and q["type"] in ("short", "cloze"), q
            q["round"] = round_no
            q["questionNumber"] = len(report["questions"]) + 1
            assert page.locator("#answer-input").count() == 1
            assert page.locator(".g-prompt").inner_text() == q["prompt"]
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
                page.wait_for_selector(".g-rate-actions")
                if do_wrong:
                    page.locator('[data-action="rate-short"][data-rate="almost"]').click()
                else:
                    page.locator('[data-action="rate-short"][data-rate="got"]').click()
            else:
                wrong_answer = "一个故意写错、不能得分的答案"
                page.locator("#answer-input").fill((wrong_answer if do_wrong else q["answer"]) or "")
                page.locator('form[data-form="cloze"] button[type="submit"]').click()

            page.wait_for_selector(".g-feedback")
            after = snapshot(page)
            last = after["question"]["lastAnswer"] if after.get("question") else None
            assert last is not None, after
            assert bool(last.get("correct")) == (not do_wrong), last
            if q["type"] == "short" and do_wrong:
                # The self-rating token must never leak into the feedback UI.
                assert "almost" not in page.locator(".g-feedback").inner_text()
            if q["type"] == "short":
                assert "我记得一点，但还不能完整说出来。" in page.locator(".g-feedback").inner_text()
            last_entry = report["questions"][-1]
            last_entry["correct"] = bool(last.get("correct"))
            last_entry["wasFirstTry"] = bool(last.get("wasFirstTry"))
            last_entry["xpEarned"] = last.get("xpEarned")

            # Screenshot one wrong and one correct feedback card.
            if do_wrong and "wrong" not in captured_feedback:
                captured_feedback.add("wrong")
                page.wait_for_timeout(400)
                page.screenshot(path=str(ROOT / "game-feedback-wrong.png"), full_page=True)
            if not do_wrong and "correct" not in captured_feedback:
                captured_feedback.add("correct")
                page.wait_for_timeout(400)
                page.screenshot(path=str(ROOT / "game-feedback-correct.png"), full_page=True)

        final_snap = snapshot(page)
        assert final_snap["session"] and final_snap["session"]["phase"] == "complete", final_snap
        page.wait_for_selector(".g-complete")
        report["beforeArchive"] = final_snap["session"]
        report["completeTitle"] = page.locator("#g-complete-title").inner_text()
        report["completeLead"] = page.locator(".g-complete-lead").inner_text()
        page.wait_for_timeout(900)
        page.screenshot(path=str(ROOT / "game-complete.png"), full_page=True)

        # ----- assertions about the learning loop -----
        assert len(report["questions"]) == 13, len(report["questions"])  # 10 + 2 retry + 1 retry
        assert [q["round"] for q in report["questions"]].count(1) == 10
        assert [q["round"] for q in report["questions"]].count(2) == 2
        assert [q["round"] for q in report["questions"]].count(3) == 1
        assert wrong_made == {1: 2, 2: 1, 3: 0}, wrong_made
        assert report["rounds"][1]["retryQueue"] == 2
        assert report["rounds"][1]["rowCount"] == 2
        assert report["rounds"][2]["retryQueue"] == 1
        assert report["rounds"][2]["rowCount"] == 1
        assert report["rounds"][1]["cleared"] == 8
        assert report["rounds"][2]["cleared"] == 9
        assert report["beforeArchive"]["cleared"] == 10
        assert report["beforeArchive"]["retryQueue"] == 0
        assert report["beforeArchive"]["stats"]["wrong"] == 3
        assert report["beforeArchive"]["stats"]["firstTryCorrect"] == 8
        # A retry must not repeat a variant already shown for the same atom.
        by_atom = {}
        for q in report["questions"]:
            by_atom.setdefault(q["atomId"], []).append(q["variantId"])
        for atom_id, variants in by_atom.items():
            assert len(variants) == len(set(variants)), (atom_id, variants)
        # Round 2/3 should actually use cloze variants, proving the form type changed.
        retry_types = [q["type"] for q in report["questions"] if q["round"] > 1]
        assert "cloze" in retry_types, retry_types

        before_xp = final_snap["user"]["xp"]
        page.locator('[data-action="archive-home"]').click()
        page.wait_for_selector(".g-page-home")
        archived = snapshot(page)
        report["afterArchive"] = archived
        assert archived["session"] is None
        # XP and completion counters are awarded at the completion transition;
        # archiving only stores the summary and must not award or remove XP.
        assert archived["user"]["xp"] == before_xp
        assert before_xp > 640
        assert archived["user"]["totalCompleted"] == 5
        assert final_snap["daily"]["groupsCompleted"] == 1
        page.wait_for_timeout(400)
        page.screenshot(path=str(ROOT / "game-home-after.png"), full_page=True)

        report["errors"] = report["errors"]
        assert report["errors"] == [], report["errors"]
        log("rounds", report["rounds"])
        log("question types by round", {
            str(r): [q["type"] for q in report["questions"] if q["round"] == r] for r in (1, 2, 3)
        })
        log("beforeArchive", report["beforeArchive"])
        log("afterArchive user/daily", {"user": archived["user"], "daily": archived["daily"]})
        log("completeTitle", report["completeTitle"])
        print("GAME E2E PASS")
        browser.close()


if __name__ == "__main__":
    main()
