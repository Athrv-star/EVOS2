# End-to-end smoke test: drives every screen in headless Chrome and saves screenshots.
# Usage: npm run build && npx vite preview --port 4173 &  then  python3 e2e/smoke.py ./screenshots
# Requires: pip install playwright && playwright install chromium (or set executable_path).
import asyncio, sys
from playwright.async_api import async_playwright
URL = "http://localhost:4173/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/shots"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
        pg = await b.new_page(viewport={"width":1440,"height":900})
        errs=[]
        pg.on("pageerror", lambda e: errs.append("PAGEERR "+str(e)))
        pg.on("console", lambda m: m.type in ("error","warning") and errs.append(m.type+" "+m.text[:200]))
        await pg.goto(URL); await pg.wait_for_timeout(800)
        await pg.click("text=Start Simulation"); await pg.wait_for_timeout(700)
        await pg.click("text=Enter vehicle"); await pg.wait_for_timeout(9000)
        await pg.screenshot(path=f"{OUT}/a-drive-city.png")
        await pg.click("button[title=Control]"); await pg.wait_for_timeout(600)
        await pg.click("button:has-text('Mountain')"); await pg.click("button:has-text('Sport')"); await pg.click("button:has-text('Heavy')")
        await pg.click("button[title=Drive]"); await pg.wait_for_timeout(9000)
        await pg.screenshot(path=f"{OUT}/b-drive-mountain.png")
        await pg.keyboard.press("c"); await pg.wait_for_timeout(2500)
        await pg.screenshot(path=f"{OUT}/c-cockpit.png")
        await pg.keyboard.press("c"); await pg.keyboard.press("c")
        await pg.click("button[title='Fault Lab']"); await pg.wait_for_timeout(600)
        btns = await pg.query_selector_all("button:has-text('Start fault')")
        await btns[2].click()  # overload
        await pg.click("button[title=Drive]"); await pg.wait_for_timeout(20000)
        await pg.screenshot(path=f"{OUT}/d-drive-fault.png")
        for t,n in [("Intelligence","e-intel"),("Diagnostics","f-diag"),("Maintenance","g-maint"),("Fault Lab","h-lab"),("Monitor","i-monitor")]:
            await pg.click(f"button[title='{t}']"); await pg.wait_for_timeout(1800)
            await pg.screenshot(path=f"{OUT}/{n}.png")
        await pg.click("button[title=Control]"); await pg.wait_for_timeout(500)
        await pg.click("button:has-text('Sand')"); await pg.click("button:has-text('Rain')")
        await pg.click("button[title=Drive]"); await pg.wait_for_timeout(8000)
        await pg.screenshot(path=f"{OUT}/j-sand-rain.png")
        fps = await pg.evaluate("""() => new Promise(r => { let n=0; const t0=performance.now(); function f(){ n++; if(performance.now()-t0<3000) requestAnimationFrame(f); else r(n/3) } requestAnimationFrame(f) })""")
        print("FPS (software GL, headless):", round(fps,1))
        print("ERRORS:", [e for e in errs if 'ERR_CONNECTION_REFUSED' not in e][:12])
        await b.close()
asyncio.run(main())
