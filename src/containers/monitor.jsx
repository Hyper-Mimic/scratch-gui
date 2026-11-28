import bindAll from 'lodash.bindall';
import React from 'react';
import {guiConfirm, guiAlert, guiPrompt} from '../lib/alert-dialogs';
import PropTypes from 'prop-types';
import {injectIntl, intlShape, defineMessages} from 'react-intl';

import monitorAdapter from '../lib/monitor-adapter.js';
import MonitorComponent, {monitorModes} from '../components/monitor/monitor.jsx';
import {
    addMonitorRect,
    getInitialPosition,
    moveMonitorRect,
    resizeMonitorRect,
    removeMonitorRect
} from '../reducers/monitor-layout';
import {getVariable, setVariableValue} from '../lib/variable-utils';
import importCSV from '../lib/import-csv';
import downloadBlob from '../lib/download-blob';
import {Theme} from '../lib/themes';
import {measureMonitorScale} from '../lib/monitor-scale.js';
import {resetMonitorStyle, setMonitorZOrder, RESTORE_MONITOR_EVENT} from '../lib/monitor-style.js';
import SliderPrompt from './slider-prompt.jsx';

import {connect} from 'react-redux';
import VM from 'scratch-vm';

const availableModes = opcode => (
    monitorModes.filter(t => {
        if (opcode === 'data_variable') {
            return t !== 'list';
        } else if (opcode === 'data_listcontents') {
            return t === 'list';
        }
        return t !== 'slider' && t !== 'list';
    })
);

const messages = defineMessages({
    columnPrompt: {
        defaultMessage: 'Which column should be used (1-{numberOfColumns})?',
        description: 'Prompt for which column should be used',
        id: 'gui.monitors.importListColumnPrompt'
    }
});

class Monitor extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleBringToFront',
            'handleSendToBack',
            'handleDragStart',
            'handleHide',
            'handleNextMode',
            'handleRestoreDefault',
            'handleRestoreEvent',
            'finishRestoreDefault',
            'handleSetModeToDefault',
            'handleSetModeToLarge',
            'handleSetModeToSlider',
            'handleSliderPromptClose',
            'handleSliderPromptOk',
            'handleSliderPromptOpen',
            'handleImport',
            'handleExport',
            'setElement'
        ]);
        this.state = {
            sliderPrompt: false
        };
    }
    componentDidMount () {
        let rect;

        const isNum = num => typeof num === 'number' && !isNaN(num);

        // Load the VM provided position if not loaded already
        // If a monitor has numbers for the x and y positions, load the saved position.
        // Otherwise, auto-position the monitor.
        if (isNum(this.props.x) && isNum(this.props.y) &&
            !this.props.monitorLayout.savedMonitorPositions[this.props.id]) {
            rect = {
                upperStart: {x: this.props.x, y: this.props.y},
                lowerEnd: {x: this.props.x + this.element.offsetWidth, y: this.props.y + this.element.offsetHeight}
            };
            this.props.addMonitorRect(this.props.id, rect, true /* savePosition */);
        } else { // Newly created user monitor
            rect = getInitialPosition(
                this.props.monitorLayout, this.props.id, this.element.offsetWidth, this.element.offsetHeight);
            this.props.addMonitorRect(this.props.id, rect);
            this.props.vm.runtime.requestUpdateMonitor({
                id: this.props.id,
                x: rect.upperStart.x,
                y: rect.upperStart.y
            });
        }
        this.element.style.top = `${rect.upperStart.y}px`;
        this.element.style.left = `${rect.upperStart.x}px`;
        window.addEventListener(RESTORE_MONITOR_EVENT, this.handleRestoreEvent);
    }
    shouldComponentUpdate (nextProps, nextState) {
        if (nextState !== this.state) {
            return true;
        }
        for (const key of Object.getOwnPropertyNames(nextProps)) {
            // Don't need to rerender when other monitors are moved.
            // monitorLayout is only used during initial layout.
            // Using Object.is to tell apart 0 and -0 and avoid unnecessary re-renders for NaN
            if (key !== 'monitorLayout' && !Object.is(nextProps[key], this.props[key])) {
                return true;
            }
        }
        return false;
    }
    componentDidUpdate (prevProps) {
        // tw: if monitor is not draggable (ie. not in editor), do not calculate size of monitor for performance
        if (!this.props.draggable) {
            return;
        }
        this.props.resizeMonitorRect(this.props.id, this.element.offsetWidth, this.element.offsetHeight);
        // The VM publishes the restored (default) size one frame later. Wait for
        // that render before re-running auto-placement so it measures the right box.
        if (this._restorePending &&
            (prevProps.width !== this.props.width || prevProps.height !== this.props.height)) {
            this.finishRestoreDefault();
        }
    }
    componentWillUnmount () {
        window.removeEventListener(RESTORE_MONITOR_EVENT, this.handleRestoreEvent);
        clearTimeout(this._restoreTimer);
        this.stopDrag();
        this.props.removeMonitorRect(this.props.id);
    }
    stopDrag () {
        if (!this._dragMove) return;
        window.removeEventListener('pointermove', this._dragMove);
        window.removeEventListener('pointerup', this._dragEnd);
        window.removeEventListener('pointercancel', this._dragEnd);
        if (this.element) this.element.classList.remove('hm-monitor-dragging');
        this._dragMove = null;
        this._dragEnd = null;
    }
    handleDragStart (e) {
        if (e.button !== 0 || !this.props.draggable) return;
        // Slider thumbs and any other .no-drag control keep their own gesture.
        if (e.target && e.target.closest && e.target.closest('.no-drag')) return;
        const node = this.element;
        if (!node) return;
        // Do NOT cancel the pointer event: the list's value editor and its ✖
        // button rely on the compatibility mousedown/click that a cancelled
        // pointerdown would swallow. The drag threshold below keeps plain
        // clicks from being treated as moves.
        this.stopDrag();
        node.classList.add('hm-monitor-dragging');
        const scale = measureMonitorScale(node);
        const startX = e.clientX;
        const startY = e.clientY;
        const left = parseFloat(node.style.left) || 0;
        const top = parseFloat(node.style.top) || 0;
        // Clamp in screen space against the stage-sized monitor overlay, then
        // convert back to layout px. Doing it here (instead of react-draggable's
        // bounds) keeps it correct under CSS zoom / stage transform.
        const overlay = document.querySelector('.monitor-overlay');
        const overlayRect = overlay && overlay.getBoundingClientRect();
        const nodeRect = node.getBoundingClientRect();
        const minDx = overlayRect ? overlayRect.left - nodeRect.left : -Infinity;
        const maxDx = overlayRect ? Math.max(minDx, overlayRect.right - nodeRect.width - nodeRect.left) : Infinity;
        const minDy = overlayRect ? overlayRect.top - nodeRect.top : -Infinity;
        const maxDy = overlayRect ? Math.max(minDy, overlayRect.bottom - nodeRect.height - nodeRect.top) : Infinity;
        let moved = false;
        const move = ev => {
            const rawDx = ev.clientX - startX;
            const rawDy = ev.clientY - startY;
            if (!moved && Math.abs(rawDx) + Math.abs(rawDy) < 3) return;
            moved = true;
            const dx = Math.max(minDx, Math.min(rawDx, maxDx));
            const dy = Math.max(minDy, Math.min(rawDy, maxDy));
            node.style.left = `${left + dx / scale.x}px`;
            node.style.top = `${top + dy / scale.y}px`;
        };
        const end = () => {
            this.stopDrag();
            if (!moved) return;
            const newX = parseInt(node.style.left, 10) || 0;
            const newY = parseInt(node.style.top, 10) || 0;
            this.props.onDragEnd(this.props.id, newX, newY);
            this.props.vm.runtime.requestUpdateMonitor({
                id: this.props.id,
                x: newX,
                y: newY
            });
        };
        this._dragMove = move;
        this._dragEnd = end;
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
    }
    handleHide () {
        this.props.vm.runtime.requestUpdateMonitor({
            id: this.props.id,
            visible: false
        });
    }
    handleNextMode () {
        const modes = availableModes(this.props.opcode);
        const modeIndex = modes.indexOf(this.props.mode);
        const newMode = modes[(modeIndex + 1) % modes.length];
        this.props.vm.runtime.requestUpdateMonitor({
            id: this.props.id,
            mode: newMode
        });
    }
    handleRestoreDefault () {
        resetMonitorStyle(this.props.vm, this.props.id);
    }
    handleBringToFront () {
        setMonitorZOrder(this.props.vm, this.props.id, true);
    }
    handleSendToBack () {
        setMonitorZOrder(this.props.vm, this.props.id, false);
    }
    // The same reset is available from the variable/list block's flyout menu,
    // where there is no Monitor component to update the DOM directly. The
    // shared helper dispatches this event so the mounted container re-places
    // its own element either way.
    handleRestoreEvent (e) {
        if (!e.detail || e.detail.id !== this.props.id) return;
        this._restorePending = true;
        clearTimeout(this._restoreTimer);
        // Fallback for monitors whose size was already default (no prop change
        // will arrive from the VM to trigger componentDidUpdate).
        this._restoreTimer = setTimeout(() => this.finishRestoreDefault(), 120);
    }
    finishRestoreDefault () {
        if (!this._restorePending || !this.element) return;
        this._restorePending = false;
        clearTimeout(this._restoreTimer);
        // "Default position" is the top-left corner, not getInitialPosition:
        // in a crowded stage that helper falls back to random coordinates, so
        // repeated resets kept moving the monitor around instead of settling.
        const x = 0;
        const y = 0;
        this.element.style.left = `${x}px`;
        this.element.style.top = `${y}px`;
        this.props.moveMonitorRect(this.props.id, x, y, false);
        this.props.vm.runtime.requestUpdateMonitor({
            id: this.props.id,
            x,
            y
        });
    }
    handleSetModeToDefault () {
        this.props.vm.runtime.requestUpdateMonitor({
            id: this.props.id,
            mode: 'default'
        });
    }
    handleSetModeToLarge () {
        this.props.vm.runtime.requestUpdateMonitor({
            id: this.props.id,
            mode: 'large'
        });
    }
    handleSetModeToSlider () {
        this.props.vm.runtime.requestUpdateMonitor({
            id: this.props.id,
            mode: 'slider'
        });
    }
    handleSliderPromptClose () {
        this.setState({sliderPrompt: false});
    }
    handleSliderPromptOpen () {
        this.setState({sliderPrompt: true});
    }
    handleSliderPromptOk (min, max, isDiscrete) {
        const realMin = Math.min(min, max);
        const realMax = Math.max(min, max);
        this.props.vm.runtime.requestUpdateMonitor({
            id: this.props.id,
            sliderMin: realMin,
            sliderMax: realMax,
            isDiscrete: isDiscrete
        });
        this.handleSliderPromptClose();
    }
    setElement (monitorElt) {
        this.element = monitorElt;
    }
    handleImport () {
        importCSV().then(async ({rows, text}) => {
            const numberOfColumns = rows[0].length;
            let columnNumber = 1;
            if (numberOfColumns > 1) {
                const msg = this.props.intl.formatMessage(messages.columnPrompt, {numberOfColumns});
                columnNumber = parseInt(await guiPrompt({content: msg}), 10);
            }
            let newListValue;
            if (isNaN(columnNumber) || numberOfColumns === 1) {
                newListValue = text.replace(/\r/g, '').split('\n');
            } else {
                newListValue = rows.map(row => row[columnNumber - 1])
                    .filter(item => typeof item === 'string'); // CSV importer can leave undefineds
            }
            const {vm, targetId, id: variableId} = this.props;
            setVariableValue(vm, targetId, variableId, newListValue);
        });
    }
    handleExport () {
        const {vm, targetId, id: variableId} = this.props;
        const variable = getVariable(vm, targetId, variableId);
        const text = variable.value.join('\r\n');
        const blob = new Blob([text], {type: 'text/plain;charset=utf-8'});
        downloadBlob(`${variable.name}.txt`, blob);
    }
    render () {
        const monitorProps = monitorAdapter(this.props);
        const showSliderOption = availableModes(this.props.opcode).indexOf('slider') !== -1;
        const isList = this.props.mode === 'list';
        return (
            <React.Fragment>
                {this.state.sliderPrompt && <SliderPrompt
                    isDiscrete={this.props.isDiscrete}
                    maxValue={parseFloat(this.props.max)}
                    minValue={parseFloat(this.props.min)}
                    onCancel={this.handleSliderPromptClose}
                    onOk={this.handleSliderPromptOk}
                />}
                <MonitorComponent
                    componentRef={this.setElement}
                    {...monitorProps}
                    opcode={this.props.opcode}
                    draggable={this.props.draggable}
                    height={this.props.height}
                    isDiscrete={this.props.isDiscrete}
                    max={this.props.max}
                    min={this.props.min}
                    mode={this.props.mode}
                    targetId={this.props.targetId}
                    theme={this.props.theme}
                    width={this.props.width}
                    onBringToFront={this.handleBringToFront}
                    onDragStart={this.handleDragStart}
                    onExport={isList ? this.handleExport : null}
                    onImport={isList ? this.handleImport : null}
                    onHide={this.handleHide}
                    onNextMode={this.handleNextMode}
                    onRestoreDefault={this.handleRestoreDefault}
                    onSendToBack={this.handleSendToBack}
                    onSetModeToDefault={isList ? null : this.handleSetModeToDefault}
                    onSetModeToLarge={isList ? null : this.handleSetModeToLarge}
                    onSetModeToSlider={showSliderOption ? this.handleSetModeToSlider : null}
                    onSliderPromptOpen={this.handleSliderPromptOpen}
                />
            </React.Fragment>
        );
    }
}

Monitor.propTypes = {
    addMonitorRect: PropTypes.func.isRequired,
    draggable: PropTypes.bool,
    height: PropTypes.number,
    id: PropTypes.string.isRequired,
    intl: intlShape,
    isDiscrete: PropTypes.bool,
    max: PropTypes.number,
    min: PropTypes.number,
    mode: PropTypes.oneOf(['default', 'slider', 'large', 'list']),
    moveMonitorRect: PropTypes.func.isRequired,
    monitorLayout: PropTypes.shape({
        monitors: PropTypes.object, // eslint-disable-line react/forbid-prop-types
        savedMonitorPositions: PropTypes.object // eslint-disable-line react/forbid-prop-types
    }).isRequired,
    onDragEnd: PropTypes.func.isRequired,
    opcode: PropTypes.string.isRequired, // eslint-disable-line react/no-unused-prop-types
    params: PropTypes.object, // eslint-disable-line react/no-unused-prop-types, react/forbid-prop-types
    removeMonitorRect: PropTypes.func.isRequired,
    resizeMonitorRect: PropTypes.func.isRequired,
    spriteName: PropTypes.string, // eslint-disable-line react/no-unused-prop-types
    targetId: PropTypes.string,
    theme: PropTypes.instanceOf(Theme),
    toolboxXML: PropTypes.string, // eslint-disable-line react/no-unused-prop-types
    value: PropTypes.oneOfType([
        PropTypes.string,
        PropTypes.number,
        PropTypes.arrayOf(PropTypes.oneOfType([
            PropTypes.string,
            PropTypes.number
        ]))
    ]), // eslint-disable-line react/no-unused-prop-types
    vm: PropTypes.instanceOf(VM),
    width: PropTypes.number,
    x: PropTypes.number,
    y: PropTypes.number
};
Monitor.defaultProps = {
    theme: Theme.light
};
const mapStateToProps = state => ({
    monitorLayout: state.scratchGui.monitorLayout,
    theme: state.scratchGui.theme.theme,
    // render on toolbox updates since changes to the blocks could affect monitor labels, i.e. updated locale
    toolboxXML: state.scratchGui.toolbox.toolboxXML,
    vm: state.scratchGui.vm
});
const mapDispatchToProps = dispatch => ({
    addMonitorRect: (id, rect, savePosition) =>
        dispatch(addMonitorRect(id, rect.upperStart, rect.lowerEnd, savePosition)),
    resizeMonitorRect: (id, newWidth, newHeight) => dispatch(resizeMonitorRect(id, newWidth, newHeight)),
    moveMonitorRect: (id, x, y, savePosition) => dispatch(moveMonitorRect(id, x, y, savePosition)),
    removeMonitorRect: id => dispatch(removeMonitorRect(id))
});

export default injectIntl(connect(
    mapStateToProps,
    mapDispatchToProps
)(Monitor));
