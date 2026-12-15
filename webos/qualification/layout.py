"""Browser assertions for the WebOS Workbench iframe using Playwright's sync FrameLocator."""
def check_layout(frame, *, narrow=True, library=True, inspector=True):
    result = frame.locator('#app>.app').evaluate("""app => {
        const panes = {};
        for (const selector of ['.lib','.side','.center-sch','.center-an','.split-an','.scope']) {
            const el = app.querySelector(':scope > '+selector);
            if (!el || !el.getClientRects().length) continue;
            const {x,y,width,height} = el.getBoundingClientRect();
            panes[selector] = {x,y,width,height};
        }
        return {width:innerWidth,height:innerHeight,scrollWidth:app.parentElement.scrollWidth,panes};
    }""")
    width = result['width']
    assert (width <= 824) == narrow, result
    assert width >= 580 and result['scrollWidth'] <= width + 1, result
    panes = result['panes']
    assert ('.lib' in panes) == library and ('.side' in panes) == inspector, result
    center = panes.get('.center-sch') or panes['.center-an']
    assert center['width'] >= 310, result
    for name, box in panes.items():
        assert box['x'] >= 0 and box['x'] + box['width'] <= width + 1, result
        assert box['height'] > 0 and box['y'] + box['height'] <= result['height'] + 1, result
    if narrow and library and inspector:
        lib, side = panes['.lib'], panes['.side']
        assert lib['x'] == side['x'] and side['width'] >= 260, result
        assert abs(lib['y'] + lib['height'] - side['y']) <= 1, result
        assert abs(center['x'] + center['width'] - side['x']) <= 1, result
    elif not narrow and library and inspector:
        assert panes['.lib']['x'] < center['x'] < panes['.side']['x'], result
    elif narrow:
        if not library and not inspector:
            assert center['width'] >= width - 1, result
        else:
            assert panes['.lib' if library else '.side']['height'] >= result['height'] - 111, result
    return result
