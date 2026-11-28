// Some browsers have a non-functional EventTarget, so we write our own version that works everywhere.

class EventTargetShim {
    constructor () {
        this._events = {};
    }

    addEventListener (event, handler) {
        if (!this._events[event]) {
            this._events[event] = [];
        }
        this._events[event].push(handler);
    }

    removeEventListener (event, handler) {
        const handlers = this._events[event];
        if (handlers) {
            this._events[event] = handlers.filter(i => i !== handler);
        }
    }

    dispatchEvent (event) {
        const handlers = this._events[event.type];
        if (handlers) {
            for (const fn of handlers) {
                try {
                    fn(event);
                } catch (e) {
                    // 一个插件的监听器抛错不能阻断后面的监听器：切语言时靠 reenabled
                    // 通知所有插件重绘，任何一个插件持有旧 DOM 引用都不能让其他插件失效。
                    console.error(e);
                }
            }
        }
    }
}

export default EventTargetShim;
