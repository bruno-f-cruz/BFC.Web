import assert from "node:assert/strict";
import { test } from "node:test";
import * as serial from "../src/BFC.WebSerial/wwwroot/bfc-webserial.js";

function fakePort(sink) {
    const port = {
        newReadable() {
            this.readable = new ReadableStream({
                start: controller => { this.controller = controller; }
            });
            return this.controller;
        },
        async open(options) {
            this.options = options;
            this.newReadable();
            this.writable = new WritableStream(sink);
        },
        async close() {
            assert.equal(this.readable.locked, false);
            assert.equal(this.writable.locked, false);
            this.closeCount = (this.closeCount ?? 0) + 1;
        },
        getInfo() { return { usbVendorId: 0x0403, usbProductId: 0x6001 }; },
        setSignals(signals) { this.signals = signals; },
        getSignals() { return { clearToSend: true, dataSetReady: true }; }
    };
    return port;
}

function open(port) {
    return serial.open({ port }, 115200, 8, 1, "none", "none", 65536);
}

test("chooser dismissal and independent wrappers preserve browser port identity", async () => {
    const port = fakePort();
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    let selected = port;
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
            serial: {
                requestPort(options) {
                    assert.deepEqual(options.filters, [{ usbVendorId: 0x0403 }]);
                    if (!selected) throw new DOMException("Chooser dismissed", "NotFoundError");
                    return selected;
                },
                getPorts() { return [port]; }
            }
        }
    });
    try {
        assert.equal(serial.isSupported(), true);
        const first = await serial.requestPort('[{"usbVendorId":1027}]');
        const ports = await serial.getPorts();
        assert.equal(serial.getPortCount(ports), 1);
        const second = serial.getPortAt(ports, 0);
        assert.notEqual(first, second);
        assert.equal(serial.isSamePort(first, second), true);
        assert.equal(serial.getVendorId(second), 0x0403);
        assert.equal(serial.getProductId(second), 0x6001);

        selected = null;
        assert.equal(await serial.requestPort('[{"usbVendorId":1027}]'), null);
    } finally {
        if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
        else delete globalThis.navigator;
    }
});

test("closing releases a pending read and the port can be reopened", async () => {
    const port = fakePort();
    const handle = await open(port);
    const input = new Uint8Array(2);
    const pending = serial.waitForData(handle);
    assert.equal(serial.take(handle, input), -1);

    assert.equal(port.readable.locked, true);
    await serial.close(handle);
    await pending;
    assert.equal(serial.take(handle, input), 0);
    assert.equal(port.closeCount, 1);

    const reopened = await open(port);
    port.controller.enqueue(Uint8Array.of(9));
    await serial.waitForData(reopened);
    assert.equal(serial.take(reopened, input), 1);
    assert.equal(input[0], 9);
    await serial.close(reopened);
});

test("buffered data survives completed waits and follows input order", async () => {
    const port = fakePort();
    const handle = await open(port);
    port.controller.enqueue(Uint8Array.of(1, 2, 3));
    port.controller.enqueue(Uint8Array.of(4));
    port.controller.close();
    await serial.waitForData(handle);
    const first = new Uint8Array(2);
    assert.equal(serial.take(handle, first), 2);
    assert.deepEqual([...first], [1, 2]);
    assert.equal(serial.take(handle, first), 1);
    assert.equal(first[0], 3);
    await serial.waitForData(handle);
    assert.equal(serial.take(handle, first), 1);
    assert.equal(first[0], 4);
    await serial.waitForData(handle);
    assert.equal(serial.take(handle, first), 0);
    await serial.close(handle);
});

test("waiting keeps a recoverable browser read error for the next consumer", async () => {
    const port = fakePort();
    const handle = await open(port);
    const pending = serial.waitForData(handle);
    const failedReadable = port.readable;
    const failedController = port.controller;
    const replacement = port.newReadable();
    const failure = new DOMException("Receive overrun", "BufferOverrunError");
    failedController.error(failure);

    await pending;
    const input = new Uint8Array(1);
    assert.equal(failedReadable.locked, false);
    assert.throws(() => serial.take(handle, input), error => error === failure);
    replacement.enqueue(Uint8Array.of(42));
    await serial.waitForData(handle);
    assert.equal(serial.take(handle, input), 1);
    assert.equal(input[0], 42);
    await serial.close(handle);
});

test("write owns its bytes and close waits for the sink before releasing locks", async () => {
    let finish;
    const sink = new Promise(resolve => { finish = resolve; });
    const writes = [];
    const port = fakePort({
        write(chunk) {
            writes.push([...chunk]);
            return sink;
        }
    });
    const handle = await open(port);
    const mutable = Uint8Array.of(17, 23);
    serial.write(handle, mutable);
    const written = serial.getLastWrite(handle);
    mutable.fill(0);
    const closed = serial.close(handle);

    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes, [[17, 23]]);
    assert.equal(port.closeCount, undefined);
    finish();
    await written;
    await closed;
    assert.equal(port.closeCount, 1);
});

test("open releases its read lock if the writer cannot be acquired", async () => {
    const port = fakePort();
    const opening = port.open;
    port.open = async function (options) {
        await opening.call(this, options);
        this.writable = {
            locked: false,
            getWriter() { throw new Error("Writer unavailable"); }
        };
    };
    await assert.rejects(open(port), /Writer unavailable/);
    assert.equal(port.closeCount, 1);
});


test("closing an unplugged port succeeds only when both browser streams are absent", async () => {
    const port = fakePort();
    const handle = await open(port);
    const failure = new DOMException("Port already closed", "InvalidStateError");
    port.close = async () => { throw failure; };

    await assert.rejects(serial.close(handle), error => error === failure);
    port.readable = null;
    await assert.rejects(serial.close(handle), error => error === failure);
    port.writable = null;
    await serial.close(handle);
});

test("only supplied output signals are changed", async () => {
    const port = fakePort();
    const handle = await open(port);
    await serial.setSignals(handle, -1, -1, -1);
    assert.equal(port.signals, undefined);
    await serial.setSignals(handle, -1, 1, 0);
    assert.deepEqual(port.signals, { requestToSend: true, break: false });
    assert.equal(await serial.getSignals(handle), 2 | 8);
    await serial.close(handle);
});
