"""Drives the real page in Chromium. Run it with: python3 test/page_test.py"""
import functools, http.server, pathlib, threading
from playwright.sync_api import expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{server.server_address[1]}/'


def main(shots=None):
    url = serve()
    with sync_playwright() as play:
        browser = play.chromium.launch()
        page = browser.new_context(viewport={'width': 1360, 'height': 900}).new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        ask = lambda js: page.evaluate('() => { const { desk, ticket } = stopgap; return ' + js + ' }')
        shot = lambda name: shots and page.screenshot(path=f'{shots}/{name}.png')

        page.goto(url)
        page.get_by_role('button', name='Pause').click()
        size, loss = ask('ticket.qty'), ask('ticket.loss')
        assert 0 < loss <= 50_000 and ask('ticket.usual.loss') > 50_000
        expect(page.locator('#size')).to_have_text(f'{size:,} shares')

        # Dragging the stop closer makes room for more shares, and the loss still fits.
        line = page.locator('#stop').bounding_box()
        x, y = line['x'] + 400, line['y'] + line['height'] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y - 40, steps=8)
        shot('1-drag')
        page.mouse.up()
        assert ask('ticket.qty') > size and ask('ticket.loss') <= 50_000

        # The arrow keys move the line you clicked by a cent, or ten with Shift.
        before = ask('desk.plan.stop')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Shift+ArrowDown')
        assert ask('desk.plan.stop') == before - 11

        # Typing a price works too.
        page.get_by_label('Target', exact=True).fill('20.10')
        page.keyboard.press('Enter')
        assert ask('desk.plan.target') == 2010

        # Dragging across the chart measures a move and changes nothing.
        plan = ask('JSON.stringify(desk.plan)')
        box = page.locator('#canvas').bounding_box()
        page.mouse.move(box['x'] + 200, box['y'] + 120)
        page.mouse.down()
        page.mouse.move(box['x'] + 340, box['y'] + 90, steps=5)
        page.wait_for_timeout(100)
        expect(page.locator('#read')).to_contain_text('bars')
        shot('2-measure')
        page.mouse.up()
        assert ask('JSON.stringify(desk.plan)') == plan

        # A stop on the wrong side is blocked, and its button fixes it.
        page.get_by_role('button', name='Put the stop on the wrong side').click()
        expect(page.locator('#problems')).to_contain_text('Your stop is above your entry')
        expect(page.locator('#send')).to_have_text("Can't send this yet")
        shot('3-wrong-side')
        page.locator('#problems').get_by_role('button').click()
        expect(page.locator('#problems')).to_be_empty()

        # Nothing goes out during a halt.
        page.get_by_role('button', name='Halt trading').click()
        page.locator('#send').click()
        expect(page.locator('#log li').first).to_contain_text('Not sent. Trading is halted')
        assert ask('desk.held.qty') == 0
        page.get_by_role('button', name='Start trading again').click()

        # Without buyers, the same risk buys fewer shares.
        size = ask('ticket.qty')
        page.get_by_role('button', name='Make the buyers disappear').click()
        assert ask('ticket.qty') < size
        page.get_by_role('button', name='10x').click()

        # A whole trade, from the order to the exit.
        page.locator('#send').click()
        assert ask('desk.held.qty') > 0
        expect(page.locator('#size')).to_have_text('Full size')
        page.wait_for_timeout(400)
        shot('4-holding')
        page.get_by_role('button', name='Skip ahead to the exit').click()
        page.locator('#ended').wait_for(state='visible', timeout=60_000)
        page.wait_for_timeout(300)
        shot('5-ended')
        expect(page.locator('#ended')).to_contain_text('got hit')
        assert ask('desk.held.qty') == 0 and ask('ticket.problems.length') == 0

        # It remembers what you picked.
        page.keyboard.press('1')
        page.get_by_role('button', name='Mid-size stock').click()
        page.reload()
        expect(page.get_by_role('button', name='Mid-size stock')).to_have_attribute('aria-pressed', 'true')
        assert ask('desk.plan.risk') == 10_000

        # It fits on a phone.
        for width in (320, 390):
            phone = browser.new_context(viewport={'width': width, 'height': 780}, has_touch=True).new_page()
            phone.goto(url)
            phone.wait_for_timeout(500)
            assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert not errors, errors
        browser.close()
    print('The page works.')


if __name__ == '__main__':
    import sys
    main(sys.argv[1] if len(sys.argv) > 1 else None)
