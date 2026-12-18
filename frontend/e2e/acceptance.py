"""
EVOS acceptance tests A–G (spec Part 14), run in a real browser.

Usage:
    npm run build && npx vite preview --port 4173 &
    python3 e2e/acceptance.py [screenshot_dir]

The app is driven through its UI (clicks, sliders, keys). The read-only
window.__EVOS__ hook is used only to READ the shared state for assertions.
Runs in lite mode (?lite=1, 2.5-D scene) so the simulation runs in real time
without a GPU. Takes about 12 minutes, because the thermal physics is real time.
"""
import asyncio
import json
import sys
import time
from playwright.async_api import async_playwright

URL = "http://localhost:4173/?lite=1"
OUT = sys.argv[1] if len(sys.argv) > 1 else "."
results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)


async def main() -> None:
    async with async_playwright() as p:
        kw = {"executable_path": "/usr/bin/google-chrome"} if len(sys.argv) > 2 and sys.argv[2] == "--system-chrome" else {}
        b = await p.chromium.launch(**kw)
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        errors: list[str] = []
        pg.on("pageerror", lambda e: errors.append(str(e)))

        async def st(expr: str):
            return await pg.evaluate(f"(() => {{ const s = window.__EVOS__.getState(); return {expr}; }})()")

        async def nav(title: str) -> None:
            await pg.click(f"button[title='{title}']")
            await pg.wait_for_timeout(700)

        async def body() -> str:
            # textContent, not innerText: innerText applies CSS uppercase styling.
            return await pg.evaluate("document.body.textContent")

        async def lab(title: str, action: str, severity: float | None = None) -> bool:
            await nav("Fault Lab")
            return await pg.evaluate(
                """([title, action, sev]) => {
                  const card = [...document.querySelectorAll('.glass')].find(c => [...c.querySelectorAll('div')].some(d => d.textContent === title && d.className.includes('text-[15px]')));
                  if (!card) return false;
                  if (sev !== null) {
                    const r = card.querySelector('input[type=range]');
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, String(sev));
                    r.dispatchEvent(new Event('input', { bubbles: true }));
                  }
                  const btn = [...card.querySelectorAll('button')].find(x => action === 'start' ? /^Start/.test(x.textContent) : x.textContent === 'Stop fault');
                  if (!btn) return false; btn.click(); return true;
                }""",
                [title, action, severity],
            )

        async def maint(title: str, label: str) -> bool:
            await nav("Maintenance")
            return await pg.evaluate(
                """([title, label]) => {
                  const card = [...document.querySelectorAll('div.rounded-2xl')].find(c => c.textContent.includes(title) && [...c.querySelectorAll('button')].some(b => b.textContent.startsWith(label)));
                  if (!card) return false;
                  [...card.querySelectorAll('button')].find(b => b.textContent.startsWith(label)).click(); return true;
                }""",
                [title, label],
            )

        async def resolve(title: str) -> bool:
            ok = await maint(title, "Schedule inspection")
            await pg.wait_for_timeout(300)
            ok = ok and await maint(title, "Mark inspection complete")
            await pg.wait_for_timeout(300)
            ok = ok and (await maint(title, "Resolve issue") or await maint(title, "Replace bearing"))
            await pg.wait_for_timeout(500)
            return ok

        async def mean_hist(key: str, t0: float, t1: float) -> float:
            return await st(f"(() => {{ const v = s.history.filter(p => p.t >= {t0} && p.t <= {t1} && p.{key} !== null).map(p => p.{key}); return v.reduce((a,b)=>a+b,0)/Math.max(v.length,1) }})()")

        await pg.goto(URL)
        await pg.click("text=Start Simulation")
        await pg.click("text=Enter vehicle")
        await pg.wait_for_timeout(15000)

        # ---------------- G · sensor interaction ----------------
        titles = {"Current": "Electrical current analysis", "Voltage": "Voltage analysis", "Temperature": "Thermal analysis", "Vibration": "Vibration analysis", "RPM": "Motor speed analysis", "Operating time": "Operating history"}
        for card, title in titles.items():
            await pg.locator("button[aria-pressed]", has_text=card).first.click()
            dlg = pg.get_by_role("dialog", name=title)
            try:
                await dlg.wait_for(state="visible", timeout=3000)
                visible = True
            except Exception:
                visible = False
            await pg.wait_for_timeout(500)  # let the opening animation settle before measuring
            box = await dlg.bounding_box()
            await pg.keyboard.press("Escape")
            try:
                await dlg.wait_for(state="detached", timeout=3000)
                gone = True
            except Exception:
                gone = False
            check(f"G · {card} card opens '{title}', ESC closes it", visible and gone)
            check(f"G · {title} window leaves the car (screen centre) visible", box is not None and box["x"] + box["width"] < 720, f"right edge {box and round(box['x'] + box['width'])} px")
        check("G · still on DRIVE after inspecting all six sensors", await pg.locator("text=EV Intelligence").is_visible())

        # ---------------- A · overheating ----------------
        # The winding's thermal time constant is minutes, so the test (like a live
        # demo) uses a demanding climb and warms the motor up first.
        await nav("Control")
        for label in ["Mountain", "Sport", "Heavy"]:
            await pg.click(f"button:has-text('{label}')")
        await nav("Drive")
        await pg.wait_for_timeout(120000)
        await lab("Overheating", "start", 0.8)
        f = await st("s.faults.map(f => ({id: f.id, type: f.type, sev: f.severity, t: f.startedAt}))")
        check("A · overheating injected at 80 %", len(f) == 1 and f[0]["type"] == "overheating" and abs(f[0]["sev"] - 0.8) < 0.01, json.dumps(f))
        tStart = f[0]["t"]
        T0 = await st("s.frame.motor.windingTempC")
        await nav("Drive")
        await pg.wait_for_timeout(120000)
        T1 = await st("s.frame.motor.windingTempC")
        check("A · temperature rises after injection", T1 > T0 + 3, f"{T0:.1f} → {T1:.1f} °C")
        card_txt = await pg.locator("button[aria-pressed]", has_text="Temperature").first.inner_text()
        shared = await st("s.frame.sensors.temperature.value")
        import re as _re
        shown = float(_re.search(r"([0-9]+\.[0-9])", card_txt).group(1))
        check("A · DRIVE temperature card shows the shared reading", abs(shown - shared) < 1.5, f"card {shown} vs shared {shared:.1f} °C")
        await pg.locator("button[aria-pressed]", has_text="Temperature").first.click()
        dlg = pg.get_by_role("dialog", name="Thermal analysis")
        await dlg.wait_for(state="visible", timeout=3000)
        a = await dlg.inner_text()
        await pg.wait_for_timeout(4000)
        b2 = await dlg.inner_text()
        check("A · thermal analysis window updates live", a != b2 and "F-001" in b2)
        await pg.screenshot(path=f"{OUT}/A-thermal-window.png")
        await pg.keyboard.press("Escape")
        await nav("Monitor")
        check("A · MONITOR shows the overheating on the temperature tile", "Overheating active" in await body())
        await nav("Intelligence")
        last = await st("(() => { const p = s.predictions.at(-1); return { t: p.t, has: !!p.features, cond: p.condition, src: p.source } })()")
        txt = await body()
        check("A · INTELLIGENCE inference uses post-injection readings", last["t"] > tStart + 30 and last["has"], json.dumps(last))
        check("A · INTELLIGENCE lists the injected fault separately from the AI result", "Injected fault (truth)" in txt and "F-001 Overheating" in txt)
        await nav("Diagnostics")
        txt = await body()
        check("A · DIAGNOSTICS shows fault marker and recovery panel", "F-001" in txt and "Faults & recovery" in txt)
        await pg.screenshot(path=f"{OUT}/A-diagnostics.png")
        await nav("Maintenance")
        txt = await body()
        check("A · MAINTENANCE has an active overheating issue", "Motor overheating" in txt and "Active maintenance issue" in txt)
        ind = await pg.locator("button[title='Fault notifications']").inner_text()
        check("A · global indicator shows an active fault", "active fault" in ind, ind)
        await lab("Overheating", "stop")
        Tpeak = await st("s.frame.motor.windingTempC")
        await pg.wait_for_timeout(2000)
        Tq = await st("s.frame.motor.windingTempC")
        check("A · no instant reset after stopping", Tq > Tpeak - 3, f"peak {Tpeak:.1f}, +2 s {Tq:.1f} °C")
        await pg.wait_for_timeout(60000)
        Tr = await st("s.frame.motor.windingTempC")
        rec = await st("s.faultLog[0].recovery")
        check("A · gradual thermal recovery from the model", Tr < Tpeak - 5 and rec["status"] in ("recovering", "recovered"), f"{Tpeak:.1f} → {Tr:.1f} °C; {rec['note']}")
        await nav("Diagnostics")
        await pg.screenshot(path=f"{OUT}/A-recovery.png")
        await nav("Maintenance")
        check("A · issue stays open: fault cleared, inspection pending", "Fault cleared — inspection pending" in await body())
        await pg.screenshot(path=f"{OUT}/A-maintenance-pending.png")
        check("A · issue resolved manually through the lifecycle", await resolve("Motor overheating") and await st("s.issues.some(i => i.title === 'Motor overheating' && i.status === 'resolved')"))

        # ---------------- B · bearing ----------------
        tb = await st("s.frame.t")
        base = await mean_hist("vibration", tb - 20, tb)
        await lab("Bearing deterioration", "start", 1.0)
        await nav("Drive")
        await pg.wait_for_timeout(65000)
        v20 = await mean_hist("vibration", tb + 15, tb + 25)
        v60 = await mean_hist("vibration", tb + 55, tb + 65)
        check("B · vibration rises progressively", v60 > v20 > base, f"base {base:.2f}, +20 s {v20:.2f}, +60 s {v60:.2f} mm/s")
        await nav("Monitor")
        check("B · MONITOR shows the bearing fault on the vibration tile", "Bearing active" in await body())
        p_after = await st(f"s.predictions.filter(p => p.t > {tb}).length")
        check("B · INTELLIGENCE received post-injection readings", p_after > 30, f"{p_after} predictions since injection")
        await nav("Maintenance")
        check("B · MAINTENANCE records a bearing issue", "Bearing deterioration" in await body())
        await lab("Bearing deterioration", "stop")
        await pg.wait_for_timeout(10000)
        tn = await st("s.frame.t")
        v_stop = await mean_hist("vibration", tn - 5, tn)
        rec = await st("s.faultLog.find(f => f.type === 'bearing').recovery")
        check("B · stopping injection does not imply repair (damage persists)", rec["status"] == "repair-required" and v_stop > base + 1, f"{rec['note']}; vib {v_stop:.2f}")
        check("B · issue unresolved, inspection pending", await st("s.issues.some(i => i.category === 'bearing' && i.status === 'cleared-pending')"))
        await resolve("Bearing deterioration")
        await pg.wait_for_timeout(10000)
        tn = await st("s.frame.t")
        v_fix = await mean_hist("vibration", tn - 4, tn)
        check("B · vibration recovers after maintenance repair", await st("s.frame.motor.bearingDamage") == 0 and v_fix < base + 0.8, f"vib {v_fix:.2f} (baseline {base:.2f})")

        # ---------------- C · overload ----------------
        async def loss_avg() -> float:
            v = []
            for _ in range(8):
                v.append(await st("s.frame.motor.lossesKw"))
                await pg.wait_for_timeout(250)
            return sum(v) / len(v)

        L0 = await loss_avg()
        E0 = await st("s.frame.motor.equilibriumTempC")
        await lab("Electrical overload", "start", 1.0)
        await pg.wait_for_timeout(3000)
        L1 = await loss_avg()
        E1 = await st("s.frame.motor.equilibriumTempC")
        check("C · electrical losses and demand rise", L1 > L0 + 4, f"{L0:.2f} → {L1:.2f} kW")
        check("C · thermal consequence (equilibrium temperature) rises", E1 > E0 + 5, f"{E0:.1f} → {E1:.1f} °C")
        await pg.wait_for_timeout(20000)
        synced = []
        for page, needle in [("Monitor", "Overload active"), ("Intelligence", "Overload"), ("Diagnostics", "Overload"), ("Maintenance", "Electrical overload")]:
            await nav(page)
            synced.append((await body()).find(needle) >= 0)
        check("C · Monitor, Intelligence, Diagnostics and Maintenance all show it", all(synced), str(synced))
        await lab("Electrical overload", "stop")
        await pg.wait_for_timeout(3000)
        L2 = await loss_avg()
        check("C · electrical recovery after stop", L2 < L1 - 4, f"{L1:.2f} → {L2:.2f} kW")

        # ---------------- D · multiple faults ----------------
        await lab("Overheating", "start", 0.8)
        await lab("Bearing deterioration", "start", 0.8)
        await pg.wait_for_timeout(5000)
        types = await st("s.faults.map(f => f.type).sort()")
        check("D · both faults active together", types == ["bearing", "overheating"], str(types))
        cats = await st("s.issues.filter(i => i.runId === s.runId && i.status === 'active' && i.source === 'injected').map(i => i.category).sort()")
        check("D · separate maintenance issues", "bearing" in cats and "thermal" in cats, str(cats))
        await lab("Overheating", "stop")
        await pg.wait_for_timeout(2000)
        check("D · stopping overheating leaves bearing active", await st("s.faults.map(f => f.type)") == ["bearing"])
        await pg.screenshot(path=f"{OUT}/D-faultlab.png")

        # ---------------- E · navigation ----------------
        await nav("Drive")
        t_a = await st("s.frame.t")
        d_a = await st("s.frame.vehicle.distanceKm")
        await pg.wait_for_timeout(30000)
        for page in ["Monitor", "Intelligence", "Diagnostics", "Maintenance", "Fault Lab", "Control", "Drive"]:
            await nav(page)
        t_b = await st("s.frame.t")
        d_b = await st("s.frame.vehicle.distanceKm")
        ind = await pg.locator("button[title='Fault notifications']").inner_text()
        check("E · simulation kept running and state preserved across pages", t_b > t_a + 30 and d_b >= d_a, f"t {t_a:.0f}→{t_b:.0f} s, {d_a:.2f}→{d_b:.2f} km")
        check("E · notifications still visible on DRIVE", "active fault" in ind and await pg.locator("text=EV Intelligence").is_visible(), ind)
        await pg.click("button[title='Fault notifications']")
        await pg.wait_for_timeout(600)
        await pg.screenshot(path=f"{OUT}/E-notifications.png")
        await pg.keyboard.press("Escape")

        # ---------------- F · reset ----------------
        await nav("Control")
        await pg.click("text=Reset entire simulation")
        await pg.wait_for_timeout(3000)
        s_ = await st("({ faults: s.faults.length, log: s.faultLog.length, open: s.issues.filter(i => i.runId === s.runId && (i.status === 'active' || i.status === 'cleared-pending')).length, kept: s.issues.length, closed: s.issues.filter(i => i.status === 'closed-by-reset').length, hist: s.history.length, t: s.frame ? s.frame.t : 0 })")
        ind = await pg.locator("button[title='Fault notifications']").inner_text()
        check("F · active faults cleared", s_["faults"] == 0 and s_["log"] == 0, json.dumps(s_))
        check("F · telemetry restarted", s_["hist"] < 10 and s_["t"] < 10)
        check("F · no stale active warnings", s_["open"] == 0 and "System normal" in ind, ind)
        check("F · history retained per policy (open issues closed, resolved kept)", s_["kept"] > 0 and s_["closed"] > 0)

        check("No runtime errors in the page", not errors, "; ".join(errors[:3]))
        await b.close()

    passed = sum(1 for r in results if r[1])
    print(f"\n{passed}/{len(results)} checks passed")
    with open(f"{OUT}/acceptance-results.json", "w") as fh:
        json.dump([{"check": n, "pass": ok, "detail": d} for n, ok, d in results], fh, indent=1)


if __name__ == "__main__":
    t = time.time()
    asyncio.run(main())
    print(f"took {time.time() - t:.0f} s")
