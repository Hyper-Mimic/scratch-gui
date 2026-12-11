import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import Renderer from 'scratch-render';
import VM from 'scratch-vm';
import {connect} from 'react-redux';

import {STAGE_DISPLAY_SIZES} from '../lib/layout-constants';
import {getEventXY} from '../lib/touch-utils';
import VideoProvider from '../lib/video/video-provider';
import {BitmapAdapter as V2BitmapAdapter} from '@turbowarp/scratch-svg-renderer';

import StageComponent from '../components/stage/stage.jsx';

import {
    activateColorPicker,
    deactivateColorPicker
} from '../reducers/color-picker';

import {setHighQualityPenState} from '../reducers/tw';
import {
    getSetting,
    onSettingsChange,
    SETTING_FAST_PROJECT_LOADING
} from '../lib/hypermimic-settings.js';

const colorPickerRadius = 20;
const dragThreshold = 3; // Same as the block drag threshold
// Keep at least 2x the native stage resolution in the WebGL backing store.
// On the small project-page stage (or a browser zoom below 100%) one backing
// store pixel per screen pixel makes the costume text soft; oversampling here
// and letting the browser downsample keeps it legible without changing the
// canvas' CSS size or any pointer coordinates.
const MIN_BACKING_STORE_SCALE = 2;

class Stage extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'applyLazySVGRasterization',
            'attachMouseEvents',
            'cancelMouseDownTimeout',
            'detachMouseEvents',
            'handleDoubleClick',
            'handleQuestionAnswered',
            'onMouseUp',
            'onMouseMove',
            'onMouseDown',
            'onStartDrag',
            'onStopDrag',
            'onWheel',
            'onContextMenu',
            'updateRect',
            'syncRendererSize',
            'onDprChange',
            'questionListener',
            'setDragCanvas',
            'clearDragCanvas',
            'drawDragCanvas',
            'positionDragCanvas'
        ]);
        this.rendererSize = null;
        this.rendererSizeSettled = false;
        this.canvasResizeObserver = null;
        this.dprMediaQuery = null;
        this.state = {
            mouseDownTimeoutId: null,
            mouseDownPosition: null,
            isDragging: false,
            dragOffset: null,
            dragId: null,
            colorInfo: null,
            question: null
        };
        if (this.props.vm.renderer) {
            this.renderer = this.props.vm.renderer;
            this.canvas = this.renderer.canvas;
        } else {
            this.canvas = document.createElement('canvas');
            this.renderer = new Renderer(
                this.canvas,
                -this.props.customStageSize.width / 2,
                this.props.customStageSize.width / 2,
                -this.props.customStageSize.height / 2,
                this.props.customStageSize.height / 2
            );
            this.props.vm.setStageSize(
                this.props.customStageSize.width,
                this.props.customStageSize.height
            );
            this.props.vm.attachRenderer(this.renderer);

            // Only attach a video provider once because it is stateful
            this.props.vm.setVideoProvider(new VideoProvider());

            // Calling draw a single time before any project is loaded just makes
            // the canvas white instead of solid black–needed because it is not
            // possible to use CSS to style the canvas to have a different
            // default color
            this.props.vm.renderer.draw();

            // tw: handle changes to high quality pen
            this.props.vm.renderer.on('UseHighQualityRenderChanged', this.props.onHighQualityPenChanged);
        }
        this.props.vm.attachV2BitmapAdapter(new V2BitmapAdapter());
        this.applyLazySVGRasterization();
    }
    componentDidMount () {
        this.attachRectEvents();
        this.attachMouseEvents(this.canvas);
        // onMouseMove is on `document` and can fire before the first rAF of
        // syncRendererSize; seed the rect synchronously so it never reads
        // `this.rect.left` while the rect is still undefined.
        this.updateRect();
        this.syncRendererSize();
        // resize-stage applies its default layout asynchronously (and writes
        // CSS zoom straight to the DOM), so neither mount nor hm-layout-resized
        // is guaranteed to see the final canvas box. Watch the canvas itself:
        // whenever the displayed size changes, rebuild the WebGL backing store
        // at that size instead of stretching the small-stage bitmap.
        if (typeof ResizeObserver !== 'undefined') {
            this.canvasResizeObserver = new ResizeObserver(() => this.syncRendererSize());
            this.canvasResizeObserver.observe(this.canvas);
        }
        this.watchDevicePixelRatio();
        this.props.vm.runtime.addListener('QUESTION', this.questionListener);
        this.unsubscribeLazyRasterization = onSettingsChange((key, value) => {
            if (key === SETTING_FAST_PROJECT_LOADING) {
                this.applyLazySVGRasterization(value);
            }
        });
    }
    shouldComponentUpdate (nextProps, nextState) {
        return this.props.stageSize !== nextProps.stageSize ||
            this.props.isColorPicking !== nextProps.isColorPicking ||
            this.props.isPlayerOnly !== nextProps.isPlayerOnly ||
            this.state.colorInfo !== nextState.colorInfo ||
            this.props.isFullScreen !== nextProps.isFullScreen ||
            this.props.isWindowFullScreen !== nextProps.isWindowFullScreen ||
            this.props.dimensions !== nextProps.dimensions ||
            this.state.question !== nextState.question ||
            this.props.micIndicator !== nextProps.micIndicator ||
            this.props.isStarted !== nextProps.isStarted ||
            this.props.customStageSize !== nextProps.customStageSize;
    }
    componentDidUpdate (prevProps) {
        if (this.props.isColorPicking && !prevProps.isColorPicking) {
            this.startColorPickingLoop();
        } else if (!this.props.isColorPicking && prevProps.isColorPicking) {
            this.stopColorPickingLoop();
        }
        this.syncRendererSize();
    }
    componentWillUnmount () {
        if (this.rendererResizeFrame) {
            cancelAnimationFrame(this.rendererResizeFrame);
            this.rendererResizeFrame = 0;
        }
        this.detachMouseEvents(this.canvas);
        this.detachRectEvents();
        if (this.canvasResizeObserver) {
            this.canvasResizeObserver.disconnect();
            this.canvasResizeObserver = null;
        }
        this.unwatchDevicePixelRatio();
        this.stopColorPickingLoop();
        this.props.vm.runtime.removeListener('QUESTION', this.questionListener);
        if (this.unsubscribeLazyRasterization) {
            this.unsubscribeLazyRasterization();
            this.unsubscribeLazyRasterization = null;
        }
    }
    applyLazySVGRasterization (value) {
        const RendererClass = this.renderer && this.renderer.constructor;
        if (!RendererClass || typeof RendererClass.setLazySVGRasterizationEnabled !== 'function') return;
        const enabled = value === undefined ? getSetting(SETTING_FAST_PROJECT_LOADING) : !!value;
        RendererClass.setLazySVGRasterizationEnabled(enabled);
    }
    questionListener (question) {
        this.setState({question: question});
    }
    handleQuestionAnswered (answer) {
        this.setState({question: null}, () => {
            this.props.vm.runtime.emit('ANSWER', answer);
        });
    }
    startColorPickingLoop () {
        const callback = () => {
            this.animationFrameId = requestAnimationFrame(callback);
            if (typeof this.pickX === 'number') {
                this.setState({colorInfo: this.getColorInfo(this.pickX, this.pickY)});
            }
        };
        this.animationFrameId = requestAnimationFrame(callback);
    }
    stopColorPickingLoop () {
        cancelAnimationFrame(this.animationFrameId);
    }
    attachMouseEvents (canvas) {
        document.addEventListener('mousemove', this.onMouseMove);
        document.addEventListener('mouseup', this.onMouseUp);
        document.addEventListener('touchmove', this.onMouseMove);
        document.addEventListener('touchend', this.onMouseUp);
        canvas.addEventListener('mousedown', this.onMouseDown);
        canvas.addEventListener('touchstart', this.onMouseDown);
        canvas.addEventListener('wheel', this.onWheel);
        canvas.addEventListener('contextmenu', this.onContextMenu);
    }
    detachMouseEvents (canvas) {
        document.removeEventListener('mousemove', this.onMouseMove);
        document.removeEventListener('mouseup', this.onMouseUp);
        document.removeEventListener('touchmove', this.onMouseMove);
        document.removeEventListener('touchend', this.onMouseUp);
        canvas.removeEventListener('mousedown', this.onMouseDown);
        canvas.removeEventListener('touchstart', this.onMouseDown);
        canvas.removeEventListener('wheel', this.onWheel);
        canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    attachRectEvents () {
        // Browser zoom changes devicePixelRatio without changing the canvas'
        // layout size, so ResizeObserver stays quiet. Re-run the renderer size
        // here as well: otherwise the backing store keeps the old zoom's
        // resolution and the browser stretches it, which is exactly the
        // "only one zoom level is blurry" case.
        window.addEventListener('resize', this.syncRendererSize);
        window.addEventListener('scroll', this.updateRect);
        // The stage column zoom is written straight to the DOM by resize-stage,
        // so React's componentDidUpdate never sees it. Without this the WebGL
        // backing store stays at the pre-zoom size and the browser stretches
        // the bitmap -- sprites and pen marks look soft once zoomed in.
        document.addEventListener('hm-layout-resized', this.syncRendererSize);
    }
    detachRectEvents () {
        window.removeEventListener('resize', this.syncRendererSize);
        window.removeEventListener('scroll', this.updateRect);
        document.removeEventListener('hm-layout-resized', this.syncRendererSize);
    }
    // A monitor with a different scale factor changes devicePixelRatio with no
    // window resize at all. matchMedia is the only reliable notification for
    // that; re-arm it every time it fires so the query tracks the new ratio.
    watchDevicePixelRatio () {
        this.unwatchDevicePixelRatio();
        if (typeof window.matchMedia !== 'function') return;
        this.dprMediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        if (this.dprMediaQuery.addEventListener) {
            this.dprMediaQuery.addEventListener('change', this.onDprChange);
        } else if (this.dprMediaQuery.addListener) {
            this.dprMediaQuery.addListener(this.onDprChange);
        }
    }
    unwatchDevicePixelRatio () {
        if (!this.dprMediaQuery) return;
        if (this.dprMediaQuery.removeEventListener) {
            this.dprMediaQuery.removeEventListener('change', this.onDprChange);
        } else if (this.dprMediaQuery.removeListener) {
            this.dprMediaQuery.removeListener(this.onDprChange);
        }
        this.dprMediaQuery = null;
    }
    onDprChange () {
        this.watchDevicePixelRatio();
        this.syncRendererSize();
    }
    /**
     * Re-measure the (possibly zoomed) canvas box and give scratch-render the
     * new on-screen size so it can resize its backing store. Deferred to rAF:
     * resize-stage dispatches hm-layout-resized synchronously right after it
     * writes zoom/width, and reading the rect there would force a synchronous
     * layout on every pointermove of a column drag.
     */
    syncRendererSize () {
        if (this.rendererResizeFrame) return;
        this.rendererResizeFrame = requestAnimationFrame(() => {
            this.rendererResizeFrame = 0;
            if (!this.canvas || !this.renderer || !this.canvas.isConnected) return;
            this.updateRect();
            let width = this.rect.width;
            let height = this.rect.height;
            // scratch-render multiplies the size it receives by DPR. Convert
            // the native-size floor back into the logical units it expects so
            // the backing store never drops below 2x native resolution.
            const pixelRatio = window.devicePixelRatio || 1;
            try {
                const native = this.renderer.getNativeSize && this.renderer.getNativeSize();
                if (native && native[0] > 0 && native[1] > 0) {
                    width = Math.max(width, native[0] * MIN_BACKING_STORE_SCALE / pixelRatio);
                    height = Math.max(height, native[1] * MIN_BACKING_STORE_SCALE / pixelRatio);
                }
            } catch (e) {
                // renderer not fully attached yet -- use the measured size
            }
            if (width > 0 && height > 0) this.renderer.resize(width, height);
            // resize-stage mounts its handle asynchronously and only then stamps
            // the default zoom. On a cold load that can land after our first
            // frame, so re-measure once more after the layout has settled.
            if (!this.rendererSizeSettled) {
                this.rendererSizeSettled = true;
                this.syncRendererSize();
            }
        });
    }
    updateRect () {
        this.rect = this.canvas.getBoundingClientRect();
        // Read the renderer's client size together with the rect. Reading
        // clientWidth/clientHeight from every mousemove forces a synchronous
        // layout while the stage column is dragged (the drag writes flex-basis
        // and zoom just before the pointer event arrives). The window resize
        // events the drag already sends keep this cache current.
        this.rendererSize = {
            width: this.canvas.clientWidth,
            height: this.canvas.clientHeight
        };
    }
    /**
     * Mouse positions from DOM events are screen pixels relative to the stage.
     * scratch-render's picking/extraction APIs work in the canvas' client
     * coordinates, which stop being the same once the stage column zoom scales
     * the canvas. Use the client size cached with the rect so picking stays
     * under the cursor without reading layout on every pointer event.
     */
    getRendererPosition (x, y) {
        const width = (this.rendererSize && this.rendererSize.width) || this.rect.width || 1;
        const height = (this.rendererSize && this.rendererSize.height) || this.rect.height || 1;
        return [
            x * (width / (this.rect.width || 1)),
            y * (height / (this.rect.height || 1))
        ];
    }
    getRendererXY (clientX, clientY) {
        return this.getRendererPosition(clientX - this.rect.left, clientY - this.rect.top);
    }
    /**
     * CSS zoom on the stage wrapper also scales the drag canvas, which lives
     * inside that wrapper. Styles written to it must be in its own layout
     * pixels, so screen-pixel positions have to be divided by the zoom.
     */
    getStageZoom () {
        // The stage-column resize module publishes the zoom it applies as an
        // inherited custom property; computed `zoom` itself may be inherited
        // too, so multiplying it on every ancestor would over-count.
        const published = parseFloat(window.getComputedStyle(this.canvas).getPropertyValue('--hm-zoom'));
        if (published > 0) return published;
        let zoom = 1;
        for (let el = this.canvas; el && el !== document.body; el = el.parentElement) {
            const value = parseFloat(window.getComputedStyle(el).zoom);
            if (value > 0 && value !== 1) zoom *= value;
        }
        return zoom || 1;
    }
    getScratchCoords (x, y) {
        const nativeSize = this.renderer.getNativeSize();
        return [
            (nativeSize[0] / this.rect.width) * (x - (this.rect.width / 2)),
            (nativeSize[1] / this.rect.height) * (y - (this.rect.height / 2))
        ];
    }
    getColorInfo (x, y) {
        return {
            x: x,
            y: y,
            ...this.renderer.extractColor(x, y, colorPickerRadius)
        };
    }
    handleDoubleClick (e) {
        // tw: Disable editing target changing in certain circumstances to avoid lag
        if (this.props.disableEditingTargetChange) {
            return;
        }
        const {x, y} = getEventXY(e);
        // Set editing target from cursor position, if clicking on a sprite.
        const drawableId = this.renderer.pick(...this.getRendererXY(x, y));
        if (drawableId === -1) return;
        const targetId = this.props.vm.getTargetIdForDrawableId(drawableId);
        if (targetId === null) return;
        this.props.vm.setEditingTarget(targetId);
    }
    onMouseMove (e) {
        // Defensive: a document-level mousemove can arrive before mount has
        // measured the canvas (or after a remount replaced the rect).
        if (!this.rect) this.updateRect();
        const {x, y} = getEventXY(e);
        const mousePosition = [x - this.rect.left, y - this.rect.top];
        const rendererPosition = this.getRendererXY(x, y);

        if (this.props.isColorPicking) {
            // Set the pickX/Y for the color picker loop to pick up
            this.pickX = rendererPosition[0];
            this.pickY = rendererPosition[1];
        }

        if (this.state.mouseDown && !this.state.isDragging) {
            const distanceFromMouseDown = Math.sqrt(
                Math.pow(mousePosition[0] - this.state.mouseDownPosition[0], 2) +
                Math.pow(mousePosition[1] - this.state.mouseDownPosition[1], 2)
            );
            if (distanceFromMouseDown > dragThreshold) {
                this.cancelMouseDownTimeout();
                this.onStartDrag(...this.state.mouseDownPosition);
            }
        }
        if (this.state.mouseDown && this.state.isDragging) {
            // Editor drag style only updates the drag canvas, does full update at the end of drag
            // Non-editor drag style just updates the sprite continuously.
            if (this.props.useEditorDragStyle) {
                this.positionDragCanvas(mousePosition[0], mousePosition[1]);
            } else {
                const spritePosition = this.getScratchCoords(mousePosition[0], mousePosition[1]);
                this.props.vm.postSpriteInfo({
                    x: spritePosition[0] + this.state.dragOffset[0],
                    y: -(spritePosition[1] + this.state.dragOffset[1]),
                    force: true
                });
            }
        }
        const coordinates = {
            x: rendererPosition[0],
            y: rendererPosition[1],
            canvasWidth: (this.rendererSize && this.rendererSize.width) || this.rect.width,
            canvasHeight: (this.rendererSize && this.rendererSize.height) || this.rect.height
        };
        this.props.vm.postIOData('mouse', coordinates);
    }
    onMouseUp (e) {
        const {x, y} = getEventXY(e);
        const mousePosition = [x - this.rect.left, y - this.rect.top];
        const rendererPosition = this.getRendererXY(x, y);
        this.cancelMouseDownTimeout();
        this.setState({
            mouseDown: false,
            mouseDownPosition: null
        });
        const data = {
            isDown: false,
            button: e.button,
            x: rendererPosition[0],
            y: rendererPosition[1],
            canvasWidth: (this.rendererSize && this.rendererSize.width) || this.rect.width,
            canvasHeight: (this.rendererSize && this.rendererSize.height) || this.rect.height,
            wasDragged: this.state.isDragging
        };
        if (this.state.isDragging) {
            this.onStopDrag(mousePosition[0], mousePosition[1]);
        }
        this.props.vm.postIOData('mouse', data);

        if (this.props.isColorPicking &&
            mousePosition[0] > 0 && mousePosition[0] < this.rect.width &&
            mousePosition[1] > 0 && mousePosition[1] < this.rect.height
        ) {
            const {r, g, b} = this.state.colorInfo.color;
            const componentToString = c => {
                const hex = c.toString(16);
                return hex.length === 1 ? `0${hex}` : hex;
            };
            const colorString = `#${componentToString(r)}${componentToString(g)}${componentToString(b)}`;
            this.props.onDeactivateColorPicker(colorString);
            this.setState({colorInfo: null});
            this.pickX = null;
            this.pickY = null;
        }
    }
    onMouseDown (e) {
        this.updateRect();
        const {x, y} = getEventXY(e);
        const mousePosition = [x - this.rect.left, y - this.rect.top];
        const rendererPosition = this.getRendererXY(x, y);
        if (this.props.isColorPicking) {
            // Set the pickX/Y for the color picker loop to pick up
            this.pickX = rendererPosition[0];
            this.pickY = rendererPosition[1];
            // Immediately update the color picker info
            this.setState({colorInfo: this.getColorInfo(this.pickX, this.pickY)});
        } else {
            const isTouchEvent = window.TouchEvent && e instanceof TouchEvent;
            if (e.button === 0 || isTouchEvent) {
                this.setState({
                    mouseDown: true,
                    mouseDownPosition: mousePosition,
                    mouseDownTimeoutId: setTimeout(
                        this.onStartDrag.bind(this, mousePosition[0], mousePosition[1]),
                        400
                    )
                });
            }
            const data = {
                isDown: true,
                button: e.button,
                x: rendererPosition[0],
                y: rendererPosition[1],
                canvasWidth: (this.rendererSize && this.rendererSize.width) || this.rect.width,
                canvasHeight: (this.rendererSize && this.rendererSize.height) || this.rect.height
            };
            this.props.vm.postIOData('mouse', data);
            if (isTouchEvent && e.preventDefault) {
                // Prevent default to prevent touch from dragging page
                e.preventDefault();
                // But we do want any active input to be blurred
                if (document.activeElement && document.activeElement.blur) {
                    document.activeElement.blur();
                }
            }
        }
    }
    onWheel (e) {
        const data = {
            deltaX: e.deltaX,
            deltaY: e.deltaY
        };
        this.props.vm.postIOData('mouseWheel', data);
    }
    onContextMenu (e) {
        if (this.props.vm.runtime.ioDevices.mouse.usesRightClickDown) {
            e.preventDefault();
        }
    }
    cancelMouseDownTimeout () {
        if (this.state.mouseDownTimeoutId !== null) {
            clearTimeout(this.state.mouseDownTimeoutId);
        }
        this.setState({mouseDownTimeoutId: null});
    }
    /**
     * Initialize the position of the "dragged sprite" canvas
     * @param {DrawableExtraction} drawableData The data returned from renderer.extractDrawableScreenSpace
     * @param {number} x The x position of the initial drag event
     * @param {number} y The y position of the initial drag event
     */
    drawDragCanvas (drawableData, x, y) {
        const {
            imageData,
            x: boundsX,
            y: boundsY,
            width: boundsWidth,
            height: boundsHeight
        } = drawableData;
        const zoom = this.dragZoom || 1;
        this.dragCanvas.width = imageData.width;
        this.dragCanvas.height = imageData.height;
        // On high-DPI devices, the canvas size in layout-pixels is not equal to the size of the extracted data.
        // extractDrawableScreenSpace returns screen pixels, but the canvas lives inside the zoomed stage
        // wrapper, so every length written to it has to be divided by that zoom.
        this.dragCanvas.style.width = `${boundsWidth / zoom}px`;
        this.dragCanvas.style.height = `${boundsHeight / zoom}px`;

        this.dragCanvas.getContext('2d').putImageData(imageData, 0, 0);
        // Position so that pick location is at (0, 0) so that  positionDragCanvas()
        // can use translation to move to mouse position smoothly.
        this.dragCanvas.style.left = `${(boundsX - x) / zoom}px`;
        this.dragCanvas.style.top = `${(boundsY - y) / zoom}px`;
        this.dragCanvas.style.display = 'block';
    }
    clearDragCanvas () {
        this.dragCanvas.width = this.dragCanvas.height = 0;
        this.dragCanvas.style.display = 'none';
    }
    positionDragCanvas (mouseX, mouseY) {
        // mouseX/Y are relative to stage top/left, and dragCanvas is already
        // positioned so that the pick location is at (0,0). The zoom is cached
        // at drag start so a mousemove does not walk the DOM for styles.
        const zoom = this.dragZoom || 1;
        this.dragCanvas.style.transform = `translate(${mouseX / zoom}px, ${mouseY / zoom}px)`;
    }
    onStartDrag (x, y) {
        if (this.state.dragId) return;
        const drawableId = this.renderer.pick(...this.getRendererPosition(x, y));
        if (drawableId === -1) return;
        const targetId = this.props.vm.getTargetIdForDrawableId(drawableId);
        if (targetId === null) return;

        const target = this.props.vm.runtime.getTargetById(targetId);

        // Do not start drag unless in editor drag mode or target is draggable
        if (!(this.props.useEditorDragStyle || target.draggable)) return;

        // Dragging always brings the target to the front
        target.goToFront();

        const [scratchMouseX, scratchMouseY] = this.getScratchCoords(x, y);
        const offsetX = target.x - scratchMouseX;
        const offsetY = -(target.y + scratchMouseY);

        this.props.vm.startDrag(targetId);
        this.setState({
            isDragging: true,
            dragId: targetId,
            dragOffset: [offsetX, offsetY]
        });
        if (this.props.useEditorDragStyle) {
            this.dragZoom = this.getStageZoom();
            // Extract the drawable art
            const drawableData = this.renderer.extractDrawableScreenSpace(drawableId);
            this.drawDragCanvas(drawableData, x, y);
            this.positionDragCanvas(x, y);
            this.props.vm.postSpriteInfo({visible: false});
            this.props.vm.renderer.draw();
        }
    }
    onStopDrag (mouseX, mouseY) {
        const dragId = this.state.dragId;
        const commonStopDragActions = () => {
            this.props.vm.stopDrag(dragId);
            this.setState({
                isDragging: false,
                dragOffset: null,
                dragId: null
            });
        };
        if (this.props.useEditorDragStyle) {
            // Need to sequence these actions to prevent flickering.
            const spriteInfo = {visible: true};
            // First update the sprite position if dropped in the stage.
            if (mouseX > 0 && mouseX < this.rect.width &&
                mouseY > 0 && mouseY < this.rect.height) {
                const spritePosition = this.getScratchCoords(mouseX, mouseY);
                spriteInfo.x = spritePosition[0] + this.state.dragOffset[0];
                spriteInfo.y = -(spritePosition[1] + this.state.dragOffset[1]);
                spriteInfo.force = true;
            }
            this.props.vm.postSpriteInfo(spriteInfo);
            // Then clear the dragging canvas and stop drag (potentially slow if selecting sprite)
            this.clearDragCanvas();
            commonStopDragActions();
            this.props.vm.renderer.draw();
        } else {
            commonStopDragActions();
        }
    }
    setDragCanvas (canvas) {
        this.dragCanvas = canvas;
    }
    render () {
        const {
            vm, // eslint-disable-line no-unused-vars
            onActivateColorPicker, // eslint-disable-line no-unused-vars
            disableEditingTargetChange, // eslint-disable-line no-unused-vars
            ...props
        } = this.props;
        return (
            <StageComponent
                canvas={this.canvas}
                overlay={this.props.vm.runtime.renderer.overlayContainer}
                colorInfo={this.state.colorInfo}
                dragRef={this.setDragCanvas}
                question={this.state.question}
                onDoubleClick={this.handleDoubleClick}
                onQuestionAnswered={this.handleQuestionAnswered}
                {...props}
            />
        );
    }
}

Stage.propTypes = {
    onHighQualityPenChanged: PropTypes.func,
    highQualityPen: PropTypes.bool,
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    disableEditingTargetChange: PropTypes.bool,
    isColorPicking: PropTypes.bool,
    isFullScreen: PropTypes.bool.isRequired,
    isPlayerOnly: PropTypes.bool,
    isRtl: PropTypes.bool,
    isWindowFullScreen: PropTypes.bool,
    dimensions: PropTypes.arrayOf(PropTypes.number),
    isStarted: PropTypes.bool,
    micIndicator: PropTypes.bool,
    onActivateColorPicker: PropTypes.func,
    onDeactivateColorPicker: PropTypes.func,
    stageSize: PropTypes.oneOf(Object.keys(STAGE_DISPLAY_SIZES)).isRequired,
    useEditorDragStyle: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired
};

Stage.defaultProps = {
    useEditorDragStyle: true
};

const mapStateToProps = state => ({
    highQualityPen: state.scratchGui.tw.highQualityPen,
    customStageSize: state.scratchGui.customStageSize,
    disableEditingTargetChange: (
        state.scratchGui.mode.isFullScreen ||
        state.scratchGui.mode.isEmbedded ||
        state.scratchGui.mode.isPlayerOnly
    ),
    isColorPicking: state.scratchGui.colorPicker.active,
    isFullScreen: state.scratchGui.mode.isFullScreen || state.scratchGui.mode.isEmbedded,
    isPlayerOnly: state.scratchGui.mode.isPlayerOnly,
    isRtl: state.locales.isRtl,
    isWindowFullScreen: state.scratchGui.tw.isWindowFullScreen,
    dimensions: state.scratchGui.tw.dimensions,
    isStarted: state.scratchGui.vmStatus.started,
    micIndicator: state.scratchGui.micIndicator,
    // Do not use editor drag style in fullscreen or player mode.
    useEditorDragStyle: !(state.scratchGui.mode.isFullScreen || state.scratchGui.mode.isPlayerOnly)
});

const mapDispatchToProps = dispatch => ({
    // tw: handler for syncing high quality pen option changes
    onHighQualityPenChanged: enabled => dispatch(setHighQualityPenState(enabled)),
    onActivateColorPicker: () => dispatch(activateColorPicker()),
    onDeactivateColorPicker: color => dispatch(deactivateColorPicker(color))
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(Stage);
