// Pointer motion is in screen pixels, while a monitor's `left`/`top`/`width`/
// `height` are in the monitor-list's layout pixels. The ratio is the product of
// the stage wrapper's CSS `zoom` and the stage size selector's
// `transform: scale()`. Do not derive it from offsetWidth/getBoundingClientRect:
// Chromium's `zoom` changes offsetWidth too, so that ratio loses one factor.
// Probe directly: write a known layout offset, read the resulting screen value,
// then put it back. Call once per gesture (two forced layouts, then cached).
const probe = (element, property, coordinate, step) => {
    const original = element.style[property];
    const baseline = parseFloat(original) || 0;
    const before = element.getBoundingClientRect()[coordinate];
    element.style[property] = `${baseline + step}px`;
    const after = element.getBoundingClientRect()[coordinate];
    element.style[property] = original;
    const scale = (after - before) / step;
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
};

// `kind` is 'position' (left/top) or 'size' (width/height).
const measureMonitorScale = (element, kind = 'position') => {
    if (!element) return {x: 1, y: 1};
    if (kind === 'size') {
        return {
            x: probe(element, 'width', 'width', 16),
            y: probe(element, 'height', 'height', 16)
        };
    }
    return {
        x: probe(element, 'left', 'left', 16),
        y: probe(element, 'top', 'top', 16)
    };
};

export {measureMonitorScale};
